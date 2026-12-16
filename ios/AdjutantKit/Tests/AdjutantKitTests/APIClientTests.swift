import XCTest
@testable import AdjutantKit

final class APIClientTests: XCTestCase {
    var client: APIClient!

    override func setUp() async throws {
        // Configure URLSession with mock protocol
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        // Create client with custom configuration
        let clientConfig = APIClientConfiguration(
            baseURL: URL(string: "http://test.local/api")!,
            retryPolicy: .none // Disable retries for tests
        )

        client = APIClient(configuration: clientConfig, urlSessionConfiguration: sessionConfig)
    }

    override func tearDown() async throws {
        MockURLProtocol.mockHandler = nil
        client = nil
    }

    // MARK: - Model Decoding Tests

    func testCrewMemberDecoding() async throws {
        MockURLProtocol.mockHandler = MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": [
                [
                    "id": "agent-abc",
                    "name": "agent-abc",
                    "type": "agent",
                    "status": "working",
                    "currentTask": "Implementing feature",
                    "unreadMail": 2,
                    "firstSubject": "Task update",
                    "branch": "feature-xyz"
                ]
            ],
            "timestamp": "2024-01-15T10:30:00.000Z"
        ])

        let agents = try await client.getAgents()

        XCTAssertEqual(agents.count, 1)
        let agent = agents[0]
        XCTAssertEqual(agent.id, "agent-abc")
        XCTAssertEqual(agent.type, .agent)
        XCTAssertEqual(agent.status, .working)
        XCTAssertEqual(agent.branch, "feature-xyz")
    }
}

// MARK: - Retry Policy Tests

final class RetryPolicyTests: XCTestCase {
    func testDelayCalculation() {
        let policy = RetryPolicy(
            maxAttempts: 3,
            baseDelay: 1.0,
            maxDelay: 10.0,
            multiplier: 2.0,
            jitter: 0.0 // No jitter for predictable testing
        )

        // First attempt: 1s
        XCTAssertEqual(policy.delay(forAttempt: 0), 1.0)

        // Second attempt: 2s
        XCTAssertEqual(policy.delay(forAttempt: 1), 2.0)

        // Third attempt: 4s
        XCTAssertEqual(policy.delay(forAttempt: 2), 4.0)

        // Fourth attempt: 8s
        XCTAssertEqual(policy.delay(forAttempt: 3), 8.0)

        // Fifth attempt: clamped to 10s
        XCTAssertEqual(policy.delay(forAttempt: 4), 10.0)
    }

    func testJitterAddsVariance() {
        let policy = RetryPolicy(
            maxAttempts: 3,
            baseDelay: 1.0,
            maxDelay: 10.0,
            multiplier: 2.0,
            jitter: 0.5
        )

        var delays: Set<Double> = []
        for _ in 0..<10 {
            delays.insert(policy.delay(forAttempt: 0))
        }

        // With 50% jitter on 1s base, delays should vary between 0.5s and 1.5s
        for delay in delays {
            XCTAssertTrue(delay >= 0.5 && delay <= 1.5, "Delay \(delay) out of expected range")
        }

        // Should have some variance (not all the same)
        XCTAssertTrue(delays.count > 1, "Expected variance in delays with jitter")
    }

    func testDefaultPolicy() {
        let policy = RetryPolicy.default
        XCTAssertEqual(policy.maxAttempts, 3)
        XCTAssertEqual(policy.baseDelay, 1.0)
        XCTAssertEqual(policy.maxDelay, 30.0)
        XCTAssertEqual(policy.multiplier, 2.0)
        XCTAssertEqual(policy.jitter, 0.1)
    }

    func testAggressivePolicy() {
        let policy = RetryPolicy.aggressive
        XCTAssertEqual(policy.maxAttempts, 5)
        XCTAssertEqual(policy.baseDelay, 0.5)
        XCTAssertEqual(policy.maxDelay, 60.0)
    }

    func testNonePolicy() {
        let policy = RetryPolicy.none
        XCTAssertEqual(policy.maxAttempts, 0)
    }
}

// MARK: - Error Tests

final class APIErrorTests: XCTestCase {
    func testIsRetryable() {
        XCTAssertTrue(APIClientError.networkError("test").isRetryable)
        XCTAssertTrue(APIClientError.timeout.isRetryable)
        XCTAssertTrue(APIClientError.rateLimited(retryAfter: nil).isRetryable)
        XCTAssertTrue(APIClientError.httpError(statusCode: 500, message: "").isRetryable)
        XCTAssertTrue(APIClientError.httpError(statusCode: 502, message: "").isRetryable)
        XCTAssertTrue(APIClientError.httpError(statusCode: 429, message: "").isRetryable)

        XCTAssertFalse(APIClientError.cancelled.isRetryable)
        XCTAssertFalse(APIClientError.decodingError("test").isRetryable)
        XCTAssertFalse(APIClientError.invalidRequest("test").isRetryable)
        XCTAssertFalse(APIClientError.httpError(statusCode: 400, message: "").isRetryable)
        XCTAssertFalse(APIClientError.httpError(statusCode: 401, message: "").isRetryable)
        XCTAssertFalse(APIClientError.httpError(statusCode: 404, message: "").isRetryable)
    }

    func testServerErrorRetryable() {
        let internalError = ApiError(code: "INTERNAL_ERROR", message: "Server error")
        let timeoutError = ApiError(code: "TIMEOUT", message: "Timed out")
        let notFoundError = ApiError(code: "NOT_FOUND", message: "Not found")

        XCTAssertTrue(APIClientError.serverError(internalError).isRetryable)
        XCTAssertTrue(APIClientError.serverError(timeoutError).isRetryable)
        XCTAssertFalse(APIClientError.serverError(notFoundError).isRetryable)
    }

    func testConnectionProblems() {
        XCTAssertTrue(APIClientError.cannotConnect("test").isConnectionProblem)
        XCTAssertTrue(APIClientError.networkError("test").isConnectionProblem)
        XCTAssertTrue(APIClientError.timeout.isConnectionProblem)

        // The server has answered.
        XCTAssertFalse(APIClientError.httpError(statusCode: 500, message: "").isConnectionProblem)
        XCTAssertFalse(APIClientError.unauthorized.isConnectionProblem)
        // The app has changed its mind.
        XCTAssertFalse(APIClientError.cancelled.isConnectionProblem)
    }

    func testErrorDescriptions() {
        let error1 = APIClientError.networkError("No connection")
        XCTAssertTrue(error1.localizedDescription.contains("No connection"))

        let error2 = APIClientError.rateLimited(retryAfter: 60)
        XCTAssertTrue(error2.localizedDescription.contains("60"))

        let error3 = APIClientError.httpError(statusCode: 404, message: "Not Found")
        XCTAssertTrue(error3.localizedDescription.contains("404"))
    }

    func testErrorEquality() {
        let error1 = APIClientError.timeout
        let error2 = APIClientError.timeout
        XCTAssertEqual(error1, error2)

        let error3 = APIClientError.networkError("a")
        let error4 = APIClientError.networkError("a")
        XCTAssertEqual(error3, error4)

        let error5 = APIClientError.networkError("a")
        let error6 = APIClientError.networkError("b")
        XCTAssertNotEqual(error5, error6)
    }
}

final class APIClientConfigurationTests: XCTestCase {
    func testDevelopmentConfiguration() {
        let config = APIClientConfiguration.development
        XCTAssertEqual(config.baseURL.absoluteString, "http://localhost:4201/api")
        XCTAssertEqual(config.defaultTimeout, 30.0)
        XCTAssertEqual(config.terminalTimeout, 10.0)
        XCTAssertEqual(config.voiceTimeout, 60.0)
    }

    func testCustomConfiguration() {
        let config = APIClientConfiguration(
            baseURL: URL(string: "https://example.com/api")!,
            defaultTimeout: 15.0,
            terminalTimeout: 5.0,
            voiceTimeout: 120.0,
            retryPolicy: .aggressive
        )

        XCTAssertEqual(config.baseURL.absoluteString, "https://example.com/api")
        XCTAssertEqual(config.defaultTimeout, 15.0)
        XCTAssertEqual(config.terminalTimeout, 5.0)
        XCTAssertEqual(config.voiceTimeout, 120.0)
        XCTAssertEqual(config.retryPolicy.maxAttempts, 5)
    }
}

final class ApiErrorStructTests: XCTestCase {
    func testApiErrorDecoding() throws {
        let json = """
        {
            "code": "NOT_FOUND",
            "message": "Resource not found",
            "details": "The requested message does not exist"
        }
        """

        let error = try JSONDecoder().decode(ApiError.self, from: json.data(using: .utf8)!)
        XCTAssertEqual(error.code, "NOT_FOUND")
        XCTAssertEqual(error.message, "Resource not found")
        XCTAssertEqual(error.details, "The requested message does not exist")
    }

    func testApiErrorWithoutDetails() throws {
        let json = """
        {
            "code": "INTERNAL_ERROR",
            "message": "Server error"
        }
        """

        let error = try JSONDecoder().decode(ApiError.self, from: json.data(using: .utf8)!)
        XCTAssertEqual(error.code, "INTERNAL_ERROR")
        XCTAssertEqual(error.message, "Server error")
        XCTAssertNil(error.details)
    }

    func testApiErrorEquality() {
        let error1 = ApiError(code: "TEST", message: "Test message")
        let error2 = ApiError(code: "TEST", message: "Test message")
        XCTAssertEqual(error1, error2)
    }
}
