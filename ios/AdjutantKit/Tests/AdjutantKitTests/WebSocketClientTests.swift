import Combine
import XCTest
@testable import AdjutantKit

@MainActor
final class WebSocketClientTests: XCTestCase {
    private var server: FakeChatServer!
    private var client: WebSocketClient!
    private var subscriptions = Set<AnyCancellable>()

    override func setUp() async throws {
        server = FakeChatServer()
        try await server.start()
        client = WebSocketClient(baseURL: server.url, apiKey: "key", firstRetryDelay: 0.05)
    }

    override func tearDown() async throws {
        client.disconnect()
        server.stop()
        subscriptions = []
    }

    private func waitForState(_ description: String, _ isExpected: @escaping (WebSocketConnectionState) -> Bool) async {
        let reached = expectation(description: description)
        client.connectionStateSubject.first(where: isExpected).sink { _ in reached.fulfill() }.store(in: &subscriptions)
        await fulfillment(of: [reached], timeout: 5)
    }

    private func waitForConnection() async {
        await waitForState("connected") { $0 == .connected }
    }

    private func waitForRetry() async {
        await waitForState("trying again") { if case .reconnecting = $0 { true } else { false } }
    }

    private func send(_ message: [String: Any], andExpect id: String) async {
        let arrived = expectation(description: "message \(id)")
        client.messageSubject.first { $0.id == id }.sink { _ in arrived.fulfill() }.store(in: &subscriptions)
        server.send(message)
        await fulfillment(of: [arrived], timeout: 5)
    }

    func testConnects() async {
        client.connect()
        await waitForConnection()

        await send(["type": "chat_message", "id": "m1", "seq": 1], andExpect: "m1")
    }

    /// Adjutant restarts whenever it is updated.
    func testConnectsAgainAfterTheServerWasAway() async throws {
        client.connect()
        await waitForConnection()

        server.stop()
        await waitForRetry()
        // Long enough for more than one attempt to fail.
        try await Task.sleep(nanoseconds: 300_000_000)
        try await server.start()

        await waitForConnection()
    }

    func testConnectsWhenTheServerComesUpLater() async throws {
        server.stop()
        client.connect()
        await waitForRetry()

        try await server.start()

        await waitForConnection()
    }

    func testStaysDisconnectedWhenAsked() async throws {
        client.connect()
        await waitForConnection()

        client.disconnect()
        try await Task.sleep(nanoseconds: 300_000_000)

        XCTAssertEqual(client.connectionStateSubject.value, .disconnected)
    }

    /// Through Tailscale, the gate only opens the connection for a request with the key.
    func testSendsTheKeyWhenItOpensTheConnection() async {
        client.connect()
        await waitForConnection()

        XCTAssertEqual(server.upgradeHeaders["authorization"], "Bearer key")
    }

    func testTellsAKeyThatIsMissingFromOtherProblems() {
        let refused = HTTPURLResponse(url: server.url, statusCode: 401, httpVersion: nil, headerFields: nil)
        let elsewhere = HTTPURLResponse(url: server.url, statusCode: 502, httpVersion: nil, headerFields: nil)

        XCTAssertTrue(WebSocketClient.wantsKey(refused))
        XCTAssertFalse(WebSocketClient.wantsKey(elsewhere))
        XCTAssertFalse(WebSocketClient.wantsKey(nil))
    }

    func testDoesNotKeepTryingAWrongKey() async throws {
        server.acceptsKey = false
        client.connect()
        await waitForState("turned away") { $0 == .authenticating }
        await waitForState("gave up") { $0 == .disconnected }
        try await Task.sleep(nanoseconds: 300_000_000)

        XCTAssertEqual(client.connectionStateSubject.value, .disconnected)
    }

    func testReceivesALargeMessage() async {
        client.connect()
        await waitForConnection()

        // More than the usual limit for one message, which is 1 MB
        let body = String(repeating: "x", count: 3_000_000)
        await send(["type": "chat_message", "id": "large", "body": body], andExpect: "large")
    }

    // MARK: - Checking that the server still answers

    /// When the Mac goes to sleep, nothing says that the connection is gone.
    func testNoticesThatTheServerNoLongerAnswers() async throws {
        server.stop()
        server.answersPings = false
        try await server.start()
        client = WebSocketClient(baseURL: server.url, firstRetryDelay: 0.05, checkInterval: 0.2)
        client.connect()
        await waitForConnection()

        await waitForRetry()
    }

    func testStaysConnectedWhileTheServerAnswers() async throws {
        client = WebSocketClient(baseURL: server.url, firstRetryDelay: 0.05, checkInterval: 0.1)
        client.connect()
        await waitForConnection()
        var changes: [WebSocketConnectionState] = []
        client.connectionStateSubject.dropFirst().sink { changes.append($0) }.store(in: &subscriptions)

        try await Task.sleep(nanoseconds: 600_000_000)

        XCTAssertEqual(changes, [])
    }
}
