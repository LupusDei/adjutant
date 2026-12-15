import XCTest
@testable import AdjutantKit

/// Tests for `APIClient.getOverviewProjects()`.
///
/// Maps to `GET /api/overview/projects`. The response is the standard
/// `ApiResponse<OverviewProjectsResponse>` envelope; the method returns the decoded
/// `data` payload and throws an `APIClientError` on an HTTP/error envelope.
///
/// Mirrors `APIClientStyleGuideTests`: an ephemeral session wired to `MockURLProtocol`,
/// `retryPolicy: .none` so error paths surface immediately.
final class APIClientOverviewProjectsTests: XCTestCase {
    var client: APIClient!

    override func setUp() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let clientConfig = APIClientConfiguration(
            baseURL: URL(string: "http://test.local/api")!,
            retryPolicy: .none
        )
        client = APIClient(configuration: clientConfig, urlSessionConfiguration: sessionConfig)
    }

    override func tearDown() async throws {
        MockURLProtocol.mockHandler = nil
        client = nil
    }

    private static let dataPayload: Any = {
        let json = Data(MissionControlModelTests.sampleJSON.utf8)
        // The sample is a constant in this test target, so it always parses.
        return try! JSONSerialization.jsonObject(with: json)
    }()

    // MARK: - Path + method

    func testHitsOverviewProjectsPathWithGet() async throws {
        var capturedURL: URL?
        var capturedMethod: String?
        MockURLProtocol.mockHandler = { request in
            capturedURL = request.url
            capturedMethod = request.httpMethod
            return try MockURLProtocol.mockResponse(json: [
                "success": true,
                "data": Self.dataPayload,
                "timestamp": "2026-07-22T10:00:00.000Z"
            ])(request)
        }

        _ = try await client.getOverviewProjects()
        XCTAssertTrue(capturedURL!.path.hasSuffix("/overview/projects"),
                      "Expected /overview/projects, got \(capturedURL!.path)")
        XCTAssertEqual(capturedMethod, "GET")
    }

    // MARK: - Success decode

    func testDecodesRollupFromEnvelope() async throws {
        MockURLProtocol.mockHandler = MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": Self.dataPayload,
            "timestamp": "2026-07-22T10:00:00.000Z"
        ])

        let rollup = try await client.getOverviewProjects()
        XCTAssertEqual(rollup.projects.count, 2)
        XCTAssertEqual(rollup.projects[0].name, "adjutant")
        XCTAssertEqual(rollup.projects[0].activeTasks.map(\.id), ["T-134", "T-139"])
        XCTAssertTrue(rollup.projects[1].activeTasks.isEmpty)
        XCTAssertEqual(rollup.totals.tasksInProgress, 2)
    }

    // MARK: - Error path

    func testThrowsOnServerError() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 500, code: "INTERNAL_ERROR", message: "rollup failed"
        )
        do {
            _ = try await client.getOverviewProjects()
            XCTFail("Expected an error to be thrown on a 500 response")
        } catch {
            // expected — an HTTP/error envelope must surface, not decode to a value
        }
    }

    func testThrowsOnNetworkError() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockNetworkError(.notConnectedToInternet)
        do {
            _ = try await client.getOverviewProjects()
            XCTFail("Expected a network error to be thrown")
        } catch {
            // expected
        }
    }

    // MARK: - projectIds filter
    //
    // The selection drives a server-side fast path: `?projectIds=a,b,c` rolls up only the
    // chosen projects. The client comma-joins a non-empty selection into a single
    // `projectIds` query item and OMITS the param entirely for nil / empty (== "all").

    /// Decodes the `projectIds` query value from a captured request URL, if present.
    private func capturedProjectIds(from url: URL?) -> String? {
        guard let url,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        return components.queryItems?.first(where: { $0.name == "projectIds" })?.value
    }

    private func installCapturingSuccessMock(_ sink: @escaping (URLRequest) -> Void) {
        MockURLProtocol.mockHandler = { request in
            sink(request)
            return try MockURLProtocol.mockResponse(json: [
                "success": true,
                "data": Self.dataPayload,
                "timestamp": "2026-07-27T10:00:00.000Z"
            ])(request)
        }
    }

    func testDefaultCallOmitsProjectIdsQuery() async throws {
        var captured: URL?
        installCapturingSuccessMock { captured = $0.url }

        _ = try await client.getOverviewProjects()
        XCTAssertNil(capturedProjectIds(from: captured),
                     "No projectIds arg → no projectIds query param (roll up all projects)")
    }

    func testNilProjectIdsOmitsQuery() async throws {
        var captured: URL?
        installCapturingSuccessMock { captured = $0.url }

        _ = try await client.getOverviewProjects(projectIds: nil)
        XCTAssertNil(capturedProjectIds(from: captured),
                     "nil projectIds → param omitted")
    }

    func testEmptyProjectIdsOmitsQuery() async throws {
        var captured: URL?
        installCapturingSuccessMock { captured = $0.url }

        _ = try await client.getOverviewProjects(projectIds: [])
        XCTAssertNil(capturedProjectIds(from: captured),
                     "empty projectIds → param omitted (empty selection is not sent)")
    }

    func testProjectIdsEncodedAsCommaJoined() async throws {
        var captured: URL?
        installCapturingSuccessMock { captured = $0.url }

        _ = try await client.getOverviewProjects(projectIds: ["alpha", "beta", "gamma"])
        XCTAssertEqual(capturedProjectIds(from: captured), "alpha,beta,gamma",
                       "non-empty selection is comma-joined into a single projectIds item")
    }

    func testSingleProjectIdEncoded() async throws {
        var captured: URL?
        installCapturingSuccessMock { captured = $0.url }

        _ = try await client.getOverviewProjects(projectIds: ["0e578d15"])
        XCTAssertEqual(capturedProjectIds(from: captured), "0e578d15",
                       "a single-project selection encodes as just that id")
    }

    func testProjectIdsFilterStillDecodesRollup() async throws {
        installCapturingSuccessMock { _ in }
        let rollup = try await client.getOverviewProjects(projectIds: ["alpha"])
        XCTAssertEqual(rollup.projects.count, 2, "filtered call decodes the same envelope shape")
    }

    func testProjectIdsFilterPropagatesServerError() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 500, code: "INTERNAL_ERROR", message: "rollup failed"
        )
        do {
            _ = try await client.getOverviewProjects(projectIds: ["alpha"])
            XCTFail("Expected an error to surface on the filtered call too")
        } catch {
            // expected
        }
    }
}
