import XCTest
@testable import AdjutantKit

/// The permission prompts and questions of Claude sessions, as `GET /api/prompts`, the answer route
/// and the WebSocket send them (SessionCaptures).
final class SessionPromptTests: XCTestCase {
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

    private func answer(_ json: String, status: Int = 200) {
        MockURLProtocol.mockHandler = { [unowned self] request in
            asked.append(request)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, SessionCaptures.data(json))
        }
    }

    /// What the app sent, as JSON.
    private func sentBody() throws -> [String: Any] {
        let request = try XCTUnwrap(asked.last)
        let body = try XCTUnwrap(request.httpBody ?? request.httpBodyStream.map(Self.read))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
    }

    private static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }

    // MARK: - Reading them

    func testReadsThePromptsThatWait() async throws {
        answer(SessionCaptures.prompts)

        let prompts = try await client.getSessionPrompts()

        XCTAssertEqual(asked.last?.httpMethod, "GET")
        XCTAssertEqual(asked.last?.url?.path, "/api/prompts")
        XCTAssertEqual(prompts.map(\.kind), [.permission, .question, .permission])
        XCTAssertTrue(prompts.allSatisfy(\.isPending))

        let command = try XCTUnwrap(prompts.last)
        XCTAssertEqual(command.agentId, "uncle-bob")
        XCTAssertEqual(command.projectName, "corner-shop")
        XCTAssertEqual(command.summary, "touch made-by-mock.txt && ls")
        XCTAssertEqual(command.description, "Create a file and list the folder")
        XCTAssertEqual(command.always.map(\.label), [
            "Always allow access to /Users/dev/code/shop for this session",
            "Accept edits from now on",
        ])
        XCTAssertTrue(command.startedByAdjutant)
        XCTAssertEqual(command.asks, "uncle-bob wants to run:")
    }

    func testReadsAQuestionWithItsOptions() async throws {
        answer(SessionCaptures.prompts)

        let prompts = try await client.getSessionPrompts()
        let question = try XCTUnwrap(prompts.first { $0.kind == .question })

        XCTAssertEqual(question.asks, "grace asks:")
        XCTAssertEqual(question.questions.count, 1)
        XCTAssertEqual(question.questions[0].header, "Database")
        XCTAssertEqual(question.questions[0].options.map(\.label), ["SQLite", "Postgres"])
        XCTAssertEqual(question.questions[0].options[0].description, "One file, nothing to run")
        XCTAssertFalse(question.questions[0].multiSelect)
    }

    func testReadsTheLiveChanges() throws {
        let came = try JSONDecoder().decode(WsServerMessage.self, from: SessionCaptures.data(SessionCaptures.livePromptCame))
        let answered = try JSONDecoder().decode(WsServerMessage.self, from: SessionCaptures.data(SessionCaptures.livePromptAnswered))

        XCTAssertEqual(came.type, "session_prompt")
        XCTAssertEqual(came.sessionPrompt?.status, .pending)
        XCTAssertEqual(answered.sessionPrompt?.id, came.sessionPrompt?.id)
        XCTAssertEqual(answered.sessionPrompt?.status, .answered)
        XCTAssertEqual(answered.sessionPrompt?.outcome, "Answered in Adjutant: A flat file")
    }

    func testReadsAKindAndAStatusThatAreNewToTheApp() throws {
        let json = SessionCaptures.livePromptCame
            .replacingOccurrences(of: #""kind":"question""#, with: #""kind":"plan""#)
            .replacingOccurrences(of: #""status":"pending""#, with: #""status":"expired""#)

        let prompt = try XCTUnwrap(try JSONDecoder().decode(WsServerMessage.self, from: SessionCaptures.data(json)).sessionPrompt)

        XCTAssertEqual(prompt.kind, .unknown)
        XCTAssertEqual(prompt.status, .unknown)
        XCTAssertFalse(prompt.isPending)
    }

    func testSaysWhatEachToolWantsInTheWebAppsWords() throws {
        let prompt = try XCTUnwrap(try JSONDecoder().decode(
            ApiResponse<[SessionPrompt]>.self, from: SessionCaptures.data(SessionCaptures.prompts)
        ).data?.first)
        func wants(_ tool: String, label: String? = nil) -> String {
            SessionPrompt(
                id: prompt.id, sessionId: prompt.sessionId, agentId: prompt.agentId, projectId: prompt.projectId,
                projectName: prompt.projectName, kind: .permission, toolName: tool, toolLabel: label ?? tool,
                summary: prompt.summary, description: nil, questions: [], always: [], permissionMode: nil,
                startedByAdjutant: false, status: .pending, outcome: nil, createdAt: prompt.createdAt, resolvedAt: nil
            ).wants
        }

        XCTAssertEqual(wants("Bash"), "wants to run")
        XCTAssertEqual(wants("Write"), "wants to change")
        XCTAssertEqual(wants("WebFetch"), "wants to open")
        XCTAssertEqual(wants("mcp__github__get_issue", label: "github: get_issue"), "wants to use github: get_issue")
    }

    // MARK: - Answering

    func testAllows() async throws {
        answer(SessionCaptures.answered)

        _ = try await client.answerSessionPrompt(id: "98cbe828-466b-46fd-a3a8-64ca6ec53998", .allow)

        XCTAssertEqual(asked.last?.httpMethod, "POST")
        XCTAssertEqual(asked.last?.url?.path, "/api/prompts/98cbe828-466b-46fd-a3a8-64ca6ec53998/answer")
        XCTAssertEqual(try sentBody() as NSDictionary, ["choice": "allow"])
    }

    func testDeniesWithoutAMessage() async throws {
        answer(SessionCaptures.answered)

        _ = try await client.answerSessionPrompt(id: "p", .deny())

        XCTAssertEqual(try sentBody() as NSDictionary, ["choice": "deny"])
    }

    func testChoosesOneOfTheAlwaysSuggestionsAndReadsTheOutcome() async throws {
        answer(SessionCaptures.answered)

        let settled = try await client.answerSessionPrompt(id: "p", .always(index: 1))

        XCTAssertEqual(try sentBody() as NSDictionary, ["choice": "always", "index": 1])
        XCTAssertEqual(settled.status, .answered)
        XCTAssertEqual(settled.outcome, "Allowed in Adjutant: Accept edits from now on")
    }

    func testAnswersAQuestionWithOneLabelOrATextOfOnesOwn() async throws {
        answer(SessionCaptures.answered)
        let question = try XCTUnwrap(try JSONDecoder().decode(
            WsServerMessage.self, from: SessionCaptures.data(SessionCaptures.livePromptCame)
        ).sessionPrompt)

        _ = try await client.answerSessionPrompt(
            id: question.id,
            .answering(question, with: ["Which database should the shop use?": ["A flat file"]])
        )

        XCTAssertEqual(try sentBody() as NSDictionary, [
            "choice": "answer",
            "answers": ["Which database should the shop use?": "A flat file"],
        ])
    }

    func testAnswersAQuestionThatTakesManyWithAllItsLabels() async throws {
        answer(SessionCaptures.answered)
        let json = SessionCaptures.livePromptCame.replacingOccurrences(of: #""multiSelect":false"#, with: #""multiSelect":true"#)
        let question = try XCTUnwrap(try JSONDecoder().decode(WsServerMessage.self, from: SessionCaptures.data(json)).sessionPrompt)

        _ = try await client.answerSessionPrompt(
            id: question.id,
            .answering(question, with: ["Which database should the shop use?": ["SQLite", "Postgres"]])
        )

        XCTAssertEqual(try sentBody() as NSDictionary, [
            "choice": "answer",
            "answers": ["Which database should the shop use?": ["SQLite", "Postgres"]],
        ])
    }

    func testKnowsAPromptThatWasAnsweredElsewhere() async throws {
        answer(SessionCaptures.answeredAlready, status: 409)

        do {
            _ = try await client.answerSessionPrompt(id: "p", .allow)
            XCTFail("A prompt settled already can't be answered")
        } catch {
            XCTAssertTrue(SessionProblem.isConflict(error))
            XCTAssertEqual(SessionProblem.message(for: error), "This was settled already: Allowed in Adjutant: Accept edits from now on")
        }
    }
}
