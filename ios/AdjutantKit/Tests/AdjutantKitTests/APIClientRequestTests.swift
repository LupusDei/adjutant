import XCTest
@testable import AdjutantKit

/// What every request to the server has in common.
final class APIClientRequestTests: XCTestCase {
    private var requests: [URLRequest] = []

    override func tearDown() {
        MockURLProtocol.mockHandler = nil
    }

    // MARK: - Trying again

    func testAReadIsTriedAgain() async throws {
        fail(with: .timedOut, .networkConnectionLost, then: answer(["counts": []]))

        _ = try await client.getUnreadCounts()

        XCTAssertEqual(requests.count, 3)
    }

    /// It may have arrived, and only the answer got lost.
    func testAChangeIsNotSentTwice() async {
        for lost in [URLError.Code.timedOut, .networkConnectionLost, .badServerResponse] {
            requests = []
            fail(with: lost, then: answer(["messageId": "m1", "timestamp": "2026-12-15 18:00:00"]))

            await XCTAssertFails { _ = try await self.client.sendChatMessage(agentId: "nova", body: "Once") }

            XCTAssertEqual(requests.count, 1, "\(lost)")
        }
    }

    func testAChangeIsNotSentAgainAfterAServerError() async {
        fail(then: MockURLProtocol.mockError(statusCode: 500, code: "INTERNAL_ERROR", message: "Disk full"))

        await XCTAssertFails { _ = try await self.client.sendChatMessage(agentId: "nova", body: "Once") }

        XCTAssertEqual(requests.count, 1)
    }

    /// A phone changes networks all the time.
    func testAChangeThatCannotHaveArrivedIsSentAgain() async throws {
        fail(with: .notConnectedToInternet, .cannotConnectToHost, .cannotFindHost,
             then: answer(["messageId": "m1", "timestamp": "2026-12-15 18:00:00"]))

        let sent = try await client.sendChatMessage(agentId: "nova", body: "Hello")

        XCTAssertEqual(sent.messageId, "m1")
        XCTAssertEqual(requests.count, 4)
    }

    // MARK: - Address

    func testAnIdIsEncodedOnce() async throws {
        fail(then: answer(["items": [], "total": 0, "hasMore": false]))

        _ = try await client.getConversationMessages(conversationId: "oat milk 50% ü?#")

        let url = try XCTUnwrap(requests.first?.url)
        XCTAssertEqual(url.path, "/api/conversations/oat milk 50% ü?#/messages")
        XCTAssertNil(url.query)
    }

    func testAnUnencodedPathStaysAsItIs() async throws {
        fail(then: answer(["counts": []]))

        let _: UnreadCountsResponse = try await client.requestWithEnvelope(.get, path: "/files/50% off")

        XCTAssertEqual(requests.first?.url?.path, "/api/files/50% off")
    }

    // MARK: - Refusals

    func testAnUploadSaysWhyTheServerRefusedIt() async {
        fail(then: MockURLProtocol.mockError(statusCode: 400, code: "VALIDATION_ERROR", message: "Not a picture"))

        do {
            _ = try await client.uploadImage(data: Data([1]), filename: "a.png", mimeType: "image/png")
            XCTFail("It was accepted")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Not a picture")
        }
    }

    // MARK: - Helpers

    private lazy var client: APIClient = {
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        return APIClient(
            configuration: APIClientConfiguration(
                baseURL: URL(string: "http://test.local/api")!,
                retryPolicy: RetryPolicy(maxAttempts: 3, baseDelay: 0.001)
            ),
            urlSessionConfiguration: session
        )
    }()

    private func answer(_ data: [String: Any]) -> MockURLProtocol.MockHandler {
        MockURLProtocol.mockResponse(json: ["success": true, "data": data, "timestamp": "2026-12-15T18:00:00.000Z"])
    }

    /// The first requests fail in these ways, the others get the answer.
    private func fail(with errors: URLError.Code..., then answer: @escaping MockURLProtocol.MockHandler) {
        MockURLProtocol.mockHandler = { [unowned self] request in
            requests.append(request)
            if requests.count <= errors.count { throw URLError(errors[requests.count - 1]) }
            return try answer(request)
        }
    }

    private func XCTAssertFails(_ action: () async throws -> Void, line: UInt = #line) async {
        do {
            try await action()
            XCTFail("It didn't fail", line: line)
        } catch {}
    }
}
