import XCTest
@testable import AdjutantKit

/// Starting and stopping sessions, and personas, as the sandbox answered (SessionCaptures).
final class SessionStartTests: XCTestCase {
    private var client: APIClient!
    private var asked: [URLRequest] = []

    override func setUp() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        client = APIClient(
            configuration: APIClientConfiguration(baseURL: URL(string: "http://test.local/api")!, retryPolicy: .none),
            urlSessionConfiguration: sessionConfig
        )
        asked = []
    }

    override func tearDown() async throws {
        MockURLProtocol.mockHandler = nil
        client = nil
    }

    /// Answers each request by its method and path; anything else is a 404.
    private func answer(_ routes: [String: (Int, String)]) {
        MockURLProtocol.mockHandler = { [unowned self] request in
            asked.append(request)
            let key = "\(request.httpMethod ?? "") \(request.url?.path ?? "")"
            let (status, json) = routes[key] ?? (404, #"{"success":false,"error":{"code":"NOT_FOUND","message":"\#(key)"}}"#)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, SessionCaptures.data(json))
        }
    }

    private func sentBody() throws -> [String: Any] {
        let request = try XCTUnwrap(asked.last)
        var body = request.httpBody
        if body == nil, let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                data.append(buffer, count: count)
            }
            body = data
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(body)) as? [String: Any])
    }

    // MARK: - Sessions

    func testReadsThePersonaAndHowAdjutantStartedASession() async throws {
        answer(["GET /api/sessions": (200, SessionCaptures.sessions)])

        let sessions = try await client.getSessions()

        XCTAssertEqual(sessions.map(\.agentId), ["corner-shop-bc68", "uncle-bob", "nova", "raynor"])
        XCTAssertEqual(sessions.map(\.startedByAdjutant), [true, true, false, false])
        XCTAssertEqual(sessions.map(\.permissionMode), [.bypass, .ask, nil, nil])
        XCTAssertEqual(sessions.map { $0.persona?.name }, [nil, "Uncle Bob", nil, "Raynor"])
    }

    func testReadsASessionOfAServerFromBeforePersonas() throws {
        let json = #"{"id":"s","agentId":"a","projectId":null,"projectName":null,"cwd":"/tmp","title":null,"status":"working","startedAt":"2026-12-16T16:10:53.715Z","lastActivityAt":"2026-12-16T16:10:53.715Z","endedAt":null,"remoteUrl":null}"#

        let session = try JSONDecoder().decode(ClaudeSession.self, from: Data(json.utf8))

        XCTAssertNil(session.persona)
        XCTAssertFalse(session.startedByAdjutant)
        XCTAssertNil(session.permissionMode)
    }

    // MARK: - The start sheet

    func testReadsThePersonasAndWhichAreInUse() async throws {
        answer(["GET /api/sessions/start-options": (200, SessionCaptures.startOptions)])

        let options = try await client.getSessionStartOptions()

        XCTAssertTrue(options.claude.ready)
        XCTAssertNil(options.claude.problem)
        XCTAssertEqual(options.personas.map(\.name), ["Grace", "Raynor", "Uncle Bob"])
        XCTAssertTrue(options.personas.allSatisfy(\.isInUse))
        let bob = try XCTUnwrap(options.personas.last)
        XCTAssertEqual(bob.lastConversation(in: "2da33e23")?.at, "2026-12-16T23:18:34.500Z")
        XCTAssertNil(bob.lastConversation(in: "another-project"))
    }

    func testStartsASessionWithoutAPersona() async throws {
        answer(["POST /api/sessions/start": (201, SessionCaptures.started)])

        let started = try await client.startSession(
            StartSessionRequest(projectId: "2da33e23", personaId: nil, permissionMode: .bypass, resume: false)
        )

        XCTAssertEqual(asked.last?.timeoutInterval, 60)
        let body = try sentBody()
        XCTAssertEqual(body["projectId"] as? String, "2da33e23")
        XCTAssertTrue(body["personaId"] is NSNull, "No persona goes as null")
        XCTAssertEqual(body["permissionMode"] as? String, "bypass")
        XCTAssertEqual(body["resume"] as? Bool, false)
        XCTAssertFalse(started.resumed)
        XCTAssertTrue(started.session.startedByAdjutant)
        XCTAssertEqual(started.session.permissionMode, .bypass)
    }

    func testSaysWhyASessionCouldNotStartInTheServersWords() async throws {
        answer(["POST /api/sessions/start": (409, SessionCaptures.startBusy)])

        do {
            _ = try await client.startSession(
                StartSessionRequest(projectId: "2da33e23", personaId: "5a1283ed", permissionMode: .auto, resume: false)
            )
            XCTFail("The persona is in another session")
        } catch {
            XCTAssertEqual(
                SessionProblem.message(for: error),
                "Uncle Bob is in another session already (corner-shop). Stop it, or take the persona from it, first."
            )
            XCTAssertFalse(SessionProblem.isConflict(error), "A busy persona is not a prompt answered elsewhere")
        }
    }

    func testHasPlainWordsForEachCodeWithoutAMessage() throws {
        for code in ["logged_out", "remote_control_prompt", "folder_trust", "bypass_prompt", "exited", "no_report",
                     "busy", "claude_missing", "tmux_missing", "not_found", "not_started_here"] {
            XCTAssertNotNil(SessionProblem.message(forCode: code), code)
        }
        let error = APIClientError.serverError(ApiError(code: "remote_control_prompt", message: ""))
        XCTAssertTrue(SessionProblem.message(for: error).hasPrefix("Claude Code asks once whether to turn on Remote Control."))
        XCTAssertNil(SessionProblem.message(forCode: "something_new"))
    }

    func testTheModesAreExplainedAsInTheWebApp() {
        XCTAssertEqual(SessionPermissionMode.allCases.map(\.label), ["ASK ME", "AUTO", "BYPASS"])
        XCTAssertEqual(SessionPermissionMode.bypass.explanation, "Claude never asks. Only for a project where anything may run.")
    }

    // MARK: - Stopping, and personas, from the list

    @MainActor
    func testRefusesToStopASessionTheUserStarted() async throws {
        answer([
            "GET /api/sessions": (200, SessionCaptures.sessions),
            "POST /api/sessions/sandbox-raynor/stop": (409, SessionCaptures.stopNotStartedHere),
        ])
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let raynor = try XCTUnwrap(list.open.first { $0.id == "sandbox-raynor" })

        let problem = await list.stop(raynor)

        XCTAssertEqual(problem, "Adjutant only stops sessions it started. End this one where it runs.")
        XCTAssertEqual(list.open.count, 4)
    }

    @MainActor
    func testTakesAPersonaAwayAndShowsTheSessionUnderItsOwnName() async throws {
        let withGrace = SessionCaptures.sessions
            .replacingOccurrences(of: #""id":"sandbox-nova","agentId":"nova""#, with: #""id":"sandbox-nova","agentId":"grace""#)
        answer([
            "GET /api/sessions": (200, withGrace),
            "PUT /api/sessions/sandbox-nova/persona": (200, SessionCaptures.personaRemoved),
        ])
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let grace = try XCTUnwrap(list.open.first { $0.id == "sandbox-nova" })

        let problem = await list.setPersona(of: grace, to: nil)

        XCTAssertNil(problem)
        XCTAssertTrue(try sentBody()["personaId"] is NSNull)
        let nova = try XCTUnwrap(list.open.first { $0.id == "sandbox-nova" })
        XCTAssertEqual(nova.agentId, "nova")
        XCTAssertNil(nova.persona)
    }

    @MainActor
    func testSaysWhyASessionKeepsItsPersona() async throws {
        answer([
            "GET /api/sessions": (200, SessionCaptures.sessions),
            "PUT /api/sessions/sandbox-raynor/persona": (409, SessionCaptures.personaStartedAs),
        ])
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let raynor = try XCTUnwrap(list.open.first { $0.id == "sandbox-raynor" })

        let problem = await list.setPersona(of: raynor, to: nil)

        XCTAssertEqual(problem, "This session was started as Raynor, and stays Raynor until it ends.")
        XCTAssertEqual(list.open.first { $0.id == "sandbox-raynor" }?.persona?.name, "Raynor")
    }

    @MainActor
    func testShowsAPersonaGivenElsewhereAsItComes() async throws {
        answer(["GET /api/sessions": (200, SessionCaptures.sessions)])
        let list = SessionsViewModel(apiClient: { self.client })
        await list.load()
        let message = try JSONDecoder().decode(WsServerMessage.self, from: SessionCaptures.data(SessionCaptures.liveSessionWithPersona))

        list.apply(try XCTUnwrap(message.claudeSession))

        let grace = try XCTUnwrap(list.open.first { $0.id == "sandbox-nova" })
        XCTAssertEqual(grace.agentId, "grace")
        XCTAssertEqual(grace.persona, SessionPersona(id: "46199fd5-91ec-4229-a960-76d308293150", name: "Grace"))
    }
}
