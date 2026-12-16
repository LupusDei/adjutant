import AdjutantKit
import Combine
import XCTest
@testable import AdjutantUI

@MainActor
final class LiveConnectionTests: XCTestCase {
    private let live = LiveConnectionStub()
    private var connection: LiveConnection { live.connection }
    private let server = APIClientConfiguration(baseURL: URL(string: "http://test.local/api")!)
    private var cancellables = Set<AnyCancellable>()

    func testStartsWithoutAConnection() {
        XCTAssertEqual(connection.state, .disconnected)
        XCTAssertTrue(live.clients.isEmpty)
    }

    func testFollowsTheConnection() async {
        connection.connect(to: server)
        XCTAssertEqual(connection.state, .connecting)

        await live.connect()
        XCTAssertEqual(connection.state, .connected)

        live.lose()
        XCTAssertEqual(connection.state, .reconnecting(attempt: 1))

        connection.disconnect()
        XCTAssertEqual(connection.state, .disconnected)
        XCTAssertEqual(live.clients[0].connectionStateSubject.value, .disconnected)
    }

    func testClosesInTheBackgroundAndConnectsAgainAfterwards() async {
        connection.connect(to: server)
        await live.connect()

        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        XCTAssertEqual(live.clients[0].connectionStateSubject.value, .disconnected)
        XCTAssertEqual(connection.state, .connecting)

        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        XCTAssertEqual(live.clients.count, 2)
        await live.connect()
        XCTAssertEqual(connection.state, .connected)
    }

    func testStaysClosedAfterTheBackgroundIfNoChatIsOpen() {
        connection.connect(to: server)
        connection.disconnect()

        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)

        XCTAssertEqual(live.clients.count, 1)
        XCTAssertEqual(connection.state, .disconnected)
    }

    func testPassesOnWhatHappens() {
        var messages: [String] = []
        var agents: [String] = []
        var questions = 0
        connection.incomingMessage.sink { messages.append($0.id) }.store(in: &cancellables)
        connection.agentStatusChange.sink { agents.append($0) }.store(in: &cancellables)
        connection.questionChange.sink { questions += 1 }.store(in: &cancellables)
        connection.connect(to: server)

        live.receive(.sample("m1", from: "raynor"))
        live.clients[0].messageSubject.send(WsServerMessage(type: "agent_status", from: "nova"))
        live.clients[0].messageSubject.send(WsServerMessage(type: "typing", from: "nova", state: "thinking"))

        for event in ["question:new", "question:answered", "question:dismissed"] {
            live.clients[0].messageSubject.send(WsServerMessage(type: event))
        }

        XCTAssertEqual(messages, ["m1"])
        XCTAssertEqual(agents, ["nova"])
        XCTAssertEqual(questions, 3)
    }

    /// What the server sent when raynor's session stopped, decoded as the client does.
    func testPassesOnAChangedSession() throws {
        let sent = """
        {"type": "claude_session", "claudeSession": {"id": "sandbox-raynor", "agentId": "raynor", "projectId": "eef22e28", "projectName": "corner-shop", "cwd": "/tmp/sandbox/corner-shop", "title": "Print the receipt after a card payment", "status": "finished", "startedAt": "2026-12-16T16:10:53.715Z", "lastActivityAt": "2026-12-16T16:11:25.389Z", "endedAt": null, "remoteUrl": null}, "seq": 43}
        """
        var sessions: [ClaudeSession] = []
        connection.sessionChange.sink { sessions.append($0) }.store(in: &cancellables)
        connection.connect(to: server)

        live.clients[0].messageSubject.send(try JSONDecoder().decode(WsServerMessage.self, from: Data(sent.utf8)))
        live.clients[0].messageSubject.send(WsServerMessage(type: "claude_session"))

        XCTAssertEqual(sessions.map(\.id), ["sandbox-raynor"])
        XCTAssertEqual(sessions.first?.status, .finished)
    }
}
