import XCTest
@testable import AdjutantKit

/// The Claude Code sessions that report to Adjutant, as `GET /api/sessions` and the WebSocket send
/// them. The answers below were captured from the sandbox, with a session that has Remote Control
/// on and one that ended.
final class ClaudeSessionTests: XCTestCase {
    static let listJSON = """
    {"success":true,"data":[{"id":"sandbox-tassadar","agentId":"tassadar","projectId":"eef22e28","projectName":"corner-shop","cwd":"/Users/Reason/code/ai/adjutant/.claude/worktrees/agent-aedea260855225fd9/.sandbox/corner-shop","title":"Tidy the shelf labels","status":"ended","startedAt":"2026-12-16T16:11:35.978Z","lastActivityAt":"2026-12-16T16:11:36.004Z","endedAt":"2026-12-16T16:11:36.004Z","remoteUrl":null},{"id":"sandbox-zeratul","agentId":"zeratul","projectId":"eef22e28","projectName":"corner-shop","cwd":"/Users/Reason/code/ai/adjutant/.claude/worktrees/agent-aedea260855225fd9/.sandbox/corner-shop","title":"Check the stock of the oat milk","status":"working","startedAt":"2026-12-16T16:11:35.952Z","lastActivityAt":"2026-12-16T16:11:35.965Z","endedAt":null,"remoteUrl":"https://claude.ai/code/session_01RemoteAbc"},{"id":"sandbox-raynor","agentId":"raynor","projectId":"eef22e28","projectName":"corner-shop","cwd":"/Users/Reason/code/ai/adjutant/.claude/worktrees/agent-aedea260855225fd9/.sandbox/corner-shop","title":"Print the receipt after a card payment","status":"finished","startedAt":"2026-12-16T16:10:53.715Z","lastActivityAt":"2026-12-16T16:11:25.389Z","endedAt":null,"remoteUrl":null},{"id":"sandbox-nova","agentId":"nova","projectId":"eef22e28","projectName":"corner-shop","cwd":"/Users/Reason/code/ai/adjutant/.claude/worktrees/agent-aedea260855225fd9/.sandbox/corner-shop","title":"Correct the price of the oat milk","status":"waiting","startedAt":"2026-12-16T16:10:53.722Z","lastActivityAt":"2026-12-16T16:10:53.727Z","endedAt":null,"remoteUrl":null}],"timestamp":"2026-12-16T16:11:36.018Z"}
    """

    /// What the WebSocket sent when raynor's session stopped.
    static let liveJSON = """
    {"type": "claude_session", "claudeSession": {"id": "sandbox-raynor", "agentId": "raynor", "projectId": "eef22e28", "projectName": "corner-shop", "cwd": "/Users/Reason/code/ai/adjutant/.claude/worktrees/agent-aedea260855225fd9/.sandbox/corner-shop", "title": "Print the receipt after a card payment", "status": "finished", "startedAt": "2026-12-16T16:10:53.715Z", "lastActivityAt": "2026-12-16T16:11:25.389Z", "endedAt": null, "remoteUrl": null}, "seq": 43}
    """

    private var client: APIClient!

    override func setUp() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        client = APIClient(
            configuration: APIClientConfiguration(baseURL: URL(string: "http://test.local/api")!, retryPolicy: .none),
            urlSessionConfiguration: sessionConfig
        )
    }

    override func tearDown() async throws {
        MockURLProtocol.mockHandler = nil
        client = nil
    }

    private func answerWithTheSandbox() {
        MockURLProtocol.mockHandler = { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(Self.listJSON.utf8))
        }
    }

    // MARK: - Reading them

    func testReadsTheListOfSessions() async throws {
        var asked: URLRequest?
        MockURLProtocol.mockHandler = { request in
            asked = request
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(Self.listJSON.utf8))
        }

        let sessions = try await client.getSessions()

        XCTAssertEqual(asked?.httpMethod, "GET")
        XCTAssertEqual(asked?.url?.path, "/api/sessions")
        XCTAssertEqual(sessions.map(\.agentId), ["tassadar", "zeratul", "raynor", "nova"])
        XCTAssertEqual(sessions.map(\.status), [.ended, .working, .finished, .waiting])
        let nova = try XCTUnwrap(sessions.last)
        XCTAssertEqual(nova.id, "sandbox-nova")
        XCTAssertEqual(nova.title, "Correct the price of the oat milk")
        XCTAssertEqual(nova.place, "corner-shop")
        XCTAssertNil(nova.endedAt)
    }

    func testOffersTheClaudeAppOnlyWhileRemoteControlIsOn() async throws {
        answerWithTheSandbox()

        let sessions = try await client.getSessions()

        XCTAssertEqual(sessions.compactMap(\.remoteURL), [URL(string: "https://claude.ai/code/session_01RemoteAbc")!])
    }

    func testReadsTheLiveChange() throws {
        let message = try JSONDecoder().decode(WsServerMessage.self, from: Data(Self.liveJSON.utf8))

        XCTAssertEqual(message.type, "claude_session")
        XCTAssertEqual(message.claudeSession?.id, "sandbox-raynor")
        XCTAssertEqual(message.claudeSession?.status, .finished)
    }

    func testNamesTheFolderWhenTheProjectIsUnknown() throws {
        let json = """
        {"id":"s","agentId":"shop-1a2b","projectId":null,"projectName":null,"cwd":"/Users/me/code/shop/","title":null,"status":"working","startedAt":"2026-12-16T16:10:53.715Z","lastActivityAt":"2026-12-16T16:10:53.715Z","endedAt":null,"remoteUrl":null}
        """
        let session = try JSONDecoder().decode(ClaudeSession.self, from: Data(json.utf8))

        XCTAssertEqual(session.place, "shop")
        XCTAssertNil(session.title)
    }

    func testReadsAStatusThatIsNewToTheApp() throws {
        let json = """
        {"id":"s","agentId":"a","projectId":null,"projectName":null,"cwd":"/tmp","title":null,"status":"compacting","startedAt":"2026-12-16T16:10:53.715Z","lastActivityAt":"2026-12-16T16:10:53.715Z","endedAt":null,"remoteUrl":null}
        """
        let session = try JSONDecoder().decode(ClaudeSession.self, from: Data(json.utf8))

        XCTAssertEqual(session.status, .unknown)
        XCTAssertTrue(session.isOpen)
    }

    // MARK: - The list

    @MainActor
    func testShowsOpenSessionsWithTheLatestActivityFirst() async throws {
        answerWithTheSandbox()
        let list = SessionsViewModel(apiClient: { self.client })

        await list.load()

        XCTAssertEqual(list.open.map(\.agentId), ["zeratul", "raynor", "nova"])
        XCTAssertEqual(list.ended.map(\.agentId), ["tassadar"])
        XCTAssertFalse(list.isLoading)
        XCTAssertNil(list.loadError)
    }

    @MainActor
    func testTakesALiveChangeAndMovesTheSessionToTheTop() async throws {
        answerWithTheSandbox()
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let nova = try XCTUnwrap(list.open.last)

        list.apply(nova.changed(status: .working, lastActivityAt: "2026-12-16T16:12:00.000Z"))

        XCTAssertEqual(list.open.map(\.agentId), ["nova", "zeratul", "raynor"])
        XCTAssertEqual(list.open.first?.status, .working)
    }

    @MainActor
    func testMovesASessionThatEndsToTheEndedOnes() async throws {
        answerWithTheSandbox()
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let raynor = try XCTUnwrap(list.open.first { $0.agentId == "raynor" })

        list.apply(raynor.changed(status: .ended, lastActivityAt: "2026-12-16T16:12:00.000Z"))

        XCTAssertEqual(list.open.map(\.agentId), ["zeratul", "nova"])
        XCTAssertEqual(list.ended.map(\.agentId), ["raynor", "tassadar"])
    }

    @MainActor
    func testAddsASessionThatJustStarted() async throws {
        answerWithTheSandbox()
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let message = try JSONDecoder().decode(WsServerMessage.self, from: Data(Self.liveJSON.utf8))
        let newcomer = try XCTUnwrap(message.claudeSession).changed(
            id: "sandbox-kerrigan", agentId: "kerrigan", status: .working, lastActivityAt: "2026-12-16T16:13:00.000Z"
        )

        list.apply(newcomer)

        XCTAssertEqual(list.open.map(\.agentId), ["kerrigan", "zeratul", "raynor", "nova"])
    }

    @MainActor
    func testKeepsALiveChangeThatArrivesWhileTheListLoads() async throws {
        answerWithTheSandbox()
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let nova = try XCTUnwrap(list.open.last)
        // The server answers that nova waits, but the answer is only on its way when nova starts working.
        let asked = expectation(description: "asked for the list")
        let answer = DispatchSemaphore(value: 0)
        MockURLProtocol.mockHandler = { request in
            asked.fulfill()
            answer.wait()
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(Self.listJSON.utf8))
        }

        let loading = Task { await list.load() }
        await fulfillment(of: [asked], timeout: 5)
        list.apply(nova.changed(status: .working, lastActivityAt: "2026-12-16T16:12:00.000Z"))
        answer.signal()
        await loading.value

        XCTAssertEqual(list.open.first?.agentId, "nova")
        XCTAssertEqual(list.open.first?.status, .working)
    }

    @MainActor
    func testKeepsTheListWhenItCannotBeLoaded() async throws {
        answerWithTheSandbox()
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        MockURLProtocol.mockHandler = { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!
            return (response, Data(#"{"success":false,"error":{"code":"INTERNAL_ERROR","message":"Database is locked"}}"#.utf8))
        }

        await list.load()

        XCTAssertEqual(list.open.count, 3)
        XCTAssertNotNil(list.loadError)
    }
}

private extension ClaudeSession {
    /// The same session, as the hooks report it after a change.
    func changed(
        id: String? = nil, agentId: String? = nil, status: Status, lastActivityAt: String
    ) -> ClaudeSession {
        ClaudeSession(
            id: id ?? self.id, agentId: agentId ?? self.agentId, projectId: projectId, projectName: projectName,
            cwd: cwd, title: title, status: status, startedAt: startedAt, lastActivityAt: lastActivityAt,
            endedAt: status == .ended ? lastActivityAt : nil, remoteUrl: remoteUrl
        )
    }
}
