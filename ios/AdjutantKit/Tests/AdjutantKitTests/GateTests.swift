import Combine
import XCTest
@testable import AdjutantKit

/// The app against Adjutant's real gate, the way it reaches Adjutant through Tailscale. To run
/// these, start `npm run sandbox` in the main folder, make a key in its settings, and then:
///
///     ADJUTANT_GATE=http://127.0.0.1:4313 ADJUTANT_GATE_KEY=adj_… swift test --filter GateTests
///
/// The gate is at the sandbox's port plus three.
@MainActor
final class GateTests: XCTestCase {
    private var gate: URL!
    private var key: String!
    private var subscriptions = Set<AnyCancellable>()

    override func setUp() async throws {
        let environment = ProcessInfo.processInfo.environment
        guard let address = environment["ADJUTANT_GATE"], let key = environment["ADJUTANT_GATE_KEY"] else {
            throw XCTSkip("Needs a running sandbox and a key. How is at the top of this file.")
        }
        gate = try XCTUnwrap(URL(serverAddress: address))
        self.key = key
    }

    private func client(key: String?) -> APIClient {
        APIClient(configuration: APIClientConfiguration(baseURL: gate, apiKey: key, retryPolicy: .none))
    }

    func testRequestsGoThroughWithTheKey() async throws {
        let problem = await client(key: key).connectionProblem()
        XCTAssertNil(problem)
        _ = try await client(key: key).getStatus()
    }

    func testRequestsWithoutAKeyOrWithAWrongOneAreTurnedAway() async {
        for wrong in [nil, "adj_wrong"] {
            let problem = await client(key: wrong).connectionProblem()
            XCTAssertEqual(problem, .needsKey)
            XCTAssertEqual(problem?.message, AccessKey.problem)
        }
    }

    func testTheLiveConnectionOpensWithTheKey() async {
        let socket = WebSocketClient(baseURL: gate, apiKey: key)
        let connected = expectation(description: "connected")
        socket.connectionStateSubject.first { $0 == .connected }.sink { _ in connected.fulfill() }.store(in: &subscriptions)

        socket.connect()

        await fulfillment(of: [connected], timeout: 10)
        socket.disconnect()
    }

    func testTheLiveConnectionSaysThatTheKeyIsWrongAndStops() async throws {
        let socket = WebSocketClient(baseURL: gate, apiKey: "adj_wrong", firstRetryDelay: 0.05)
        let refused = expectation(description: "refused")
        socket.messageSubject.first { $0.code == "auth_failed" }.sink { message in
            XCTAssertEqual(message.message, AccessKey.problem)
            refused.fulfill()
        }.store(in: &subscriptions)

        socket.connect()

        await fulfillment(of: [refused], timeout: 10)
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertEqual(socket.connectionStateSubject.value, .disconnected)
    }
}
