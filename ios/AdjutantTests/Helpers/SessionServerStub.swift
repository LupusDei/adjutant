import AdjutantKit
import Foundation
@testable import AdjutantUI

/// Answers the requests of the Sessions tab with what the sandbox (`npm run sandbox`) answered,
/// and remembers them. The captures are the same as AdjutantKit's tests use.
final class SessionServerStub: @unchecked Sendable {
    private let lock = NSLock()
    private var log: [(request: String, body: Data?)] = []
    /// The answer, as status and JSON, by request such as `GET /prompts`.
    private var answers: [String: (status: Int, json: String)] = [:]

    func answer(_ request: String, status: Int = 200, with json: String) {
        lock.withLock { answers[request] = (status, json) }
    }

    /// Such as `POST /prompts/<id>/answer`, the oldest first.
    var requests: [String] { lock.withLock { log.map(\.request) } }

    /// What was sent with the latest request of this kind, as JSON.
    func body(of request: String) -> [String: Any]? {
        lock.withLock {
            log.last { $0.request == request }?.body
                .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        }
    }

    lazy var client: APIClient = {
        // An address of its own, because a test before this one may still be asking something.
        let host = "\(UUID().uuidString.lowercased()).test"
        MockURLProtocol.mockHandler = { [weak self] request in
            guard let self, request.url?.host == host else { throw URLError(.cancelled) }
            let name = "\(request.httpMethod!) \(request.url!.path.dropFirst("/api".count))"
            let answer = self.lock.withLock {
                self.log.append((name, MockURLProtocol.getBodyData(from: request)))
                return self.answers[name]
            }
            guard let answer else {
                return try MockURLProtocol.mockError(statusCode: 404, code: "NOT_FOUND", message: name)(request)
            }
            let response = HTTPURLResponse(
                url: request.url!, statusCode: answer.status, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, Data(answer.json.utf8))
        }
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        return APIClient(
            configuration: APIClientConfiguration(baseURL: URL(string: "http://\(host)/api")!, retryPolicy: .none),
            urlSessionConfiguration: session
        )
    }()
}

extension LiveConnectionStub {
    /// Passes on a message as the server sent it over the WebSocket.
    func receive(json: String) throws {
        let message = try JSONDecoder().decode(WsServerMessage.self, from: Data(json.utf8))
        clients.last?.messageSubject.send(message)
    }
}

/// Answers of the sandbox, captured on 2026-12-16 with sessions started by Adjutant through the
/// stand-ins for `claude` and `tmux`, and prompts that came through the plugin's PermissionRequest
/// hook with Claude Code's own hook input (backend/tests/fixtures/claude-prompts.json). Only the
/// folders are changed.
enum SessionCaptures {
    /// GET /api/projects.
    static let projects = #"""
    {"success":true,"data":[{"id":"2da33e23","name":"corner-shop","path":"/Users/me/adjutant/.sandbox/corner-shop","mode":"swarm","sessions":[],"createdAt":"2026-12-16T23:18:10.558Z","autoDevelop":false,"brandColorPrimary":null,"brandColorSecondary":null}],"timestamp":"2026-12-16T23:42:16.424Z"}
    """#

    /// GET /api/sessions: one session that Adjutant started in bypass mode, Uncle Bob's that it started
    /// in ask mode, nova's that the user started, and raynor's, whose name is a persona's.
    static let sessions = #"""
    {"success":true,"data":[{"id":"d532df0f-ce1e-4354-b851-092030b48358","agentId":"corner-shop-bc68","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":null,"status":"finished","startedAt":"2026-12-16T23:22:44.998Z","lastActivityAt":"2026-12-16T23:22:45.018Z","endedAt":null,"remoteUrl":null,"persona":null,"startedByAdjutant":true,"permissionMode":"bypass"},{"id":"796c762c-ed9c-4998-8686-a84f793fba84","agentId":"uncle-bob","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":null,"status":"waiting","startedAt":"2026-12-16T23:18:34.500Z","lastActivityAt":"2026-12-16T23:22:44.896Z","endedAt":null,"remoteUrl":null,"persona":{"id":"5a1283ed-0a82-4934-9fbb-cc3fa3b53c5d","name":"Uncle Bob"},"startedByAdjutant":true,"permissionMode":"ask"},{"id":"sandbox-nova","agentId":"nova","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":"Correct the price of the oat milk","status":"waiting","startedAt":"2026-12-16T23:18:10.774Z","lastActivityAt":"2026-12-16T23:20:08.330Z","endedAt":null,"remoteUrl":null,"persona":null,"startedByAdjutant":false,"permissionMode":null},{"id":"sandbox-raynor","agentId":"raynor","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":"Print the receipt after a card payment","status":"working","startedAt":"2026-12-16T23:18:10.769Z","lastActivityAt":"2026-12-16T23:18:10.772Z","endedAt":null,"remoteUrl":null,"persona":{"id":"9967714f-108d-4177-88b3-7c39ad3ee2cf","name":"Raynor"},"startedByAdjutant":false,"permissionMode":null}],"timestamp":"2026-12-16T23:22:45.266Z"}
    """#

    /// GET /api/sessions/start-options: Grace, Raynor and Uncle Bob are all in sessions; Uncle Bob has
    /// a last conversation in corner-shop.
    static let startOptions = #"""
    {"success":true,"data":{"claude":{"ready":true,"problem":null},"personas":[{"id":"46199fd5-91ec-4229-a960-76d308293150","name":"Grace","description":"Careful reviewer who reads every diff twice","agentId":"grace","sessionId":"sandbox-nova","lastConversations":[]},{"id":"9967714f-108d-4177-88b3-7c39ad3ee2cf","name":"Raynor","description":"Marshal turned rebel leader. Ships working software by refusing to let the team down.","agentId":"raynor","sessionId":"sandbox-raynor","lastConversations":[]},{"id":"5a1283ed-0a82-4934-9fbb-cc3fa3b53c5d","name":"Uncle Bob","description":"A deep architect with a passion for clean well tested software","agentId":"uncle-bob","sessionId":"796c762c-ed9c-4998-8686-a84f793fba84","lastConversations":[{"projectId":"2da33e23","sessionId":"796c762c-ed9c-4998-8686-a84f793fba84","at":"2026-12-16T23:18:34.500Z"}]}]},"timestamp":"2026-12-16T23:22:44.791Z"}
    """#

    /// GET /api/sessions/start-options, later: Uncle Bob is free again, with his last conversation in
    /// corner-shop.
    static let startOptionsUncleBobFree = #"""
    {"success":true,"data":{"claude":{"ready":true,"problem":null},"personas":[{"id":"46199fd5-91ec-4229-a960-76d308293150","name":"Grace","description":"Careful reviewer who reads every diff twice","agentId":"grace","sessionId":"sandbox-nova","lastConversations":[]},{"id":"9967714f-108d-4177-88b3-7c39ad3ee2cf","name":"Raynor","description":"Marshal turned rebel leader. Ships working software by refusing to let the team down.","agentId":"raynor","sessionId":"sandbox-raynor","lastConversations":[]},{"id":"5a1283ed-0a82-4934-9fbb-cc3fa3b53c5d","name":"Uncle Bob","description":"A deep architect with a passion for clean well tested software","agentId":"uncle-bob","sessionId":null,"lastConversations":[{"projectId":"2da33e23","sessionId":"796c762c-ed9c-4998-8686-a84f793fba84","at":"2026-12-16T23:37:15.316Z"}]}]},"timestamp":"2026-12-16T23:42:38.633Z"}
    """#

    /// POST /api/sessions/start as Uncle Bob in auto mode, continuing that conversation, 201.
    static let startedResumed = #"""
    {"success":true,"data":{"session":{"id":"796c762c-ed9c-4998-8686-a84f793fba84","agentId":"uncle-bob","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":null,"status":"finished","startedAt":"2026-12-16T23:18:34.500Z","lastActivityAt":"2026-12-16T23:42:41.891Z","endedAt":null,"remoteUrl":null,"persona":{"id":"5a1283ed-0a82-4934-9fbb-cc3fa3b53c5d","name":"Uncle Bob"},"startedByAdjutant":true,"permissionMode":"auto"},"resumed":true},"timestamp":"2026-12-16T23:42:42.117Z"}
    """#

    /// POST /api/sessions/start, 201: a session without a persona, in bypass mode.
    static let started = #"""
    {"success":true,"data":{"session":{"id":"d532df0f-ce1e-4354-b851-092030b48358","agentId":"corner-shop-bc68","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":null,"status":"finished","startedAt":"2026-12-16T23:22:44.998Z","lastActivityAt":"2026-12-16T23:22:45.018Z","endedAt":null,"remoteUrl":null,"persona":null,"startedByAdjutant":true,"permissionMode":"bypass"},"resumed":false},"timestamp":"2026-12-16T23:22:45.254Z"}
    """#

    /// POST /api/sessions/start, 409: the persona is in another session.
    static let startBusy = #"""
    {"success":false,"error":{"code":"busy","message":"Uncle Bob is in another session already (corner-shop). Stop it, or take the persona from it, first."},"timestamp":"2026-12-16T23:22:44.804Z"}
    """#

    /// POST /api/sessions/sandbox-raynor/stop, 409: a session the user started.
    static let stopNotStartedHere = #"""
    {"success":false,"error":{"code":"not_started_here","message":"Adjutant only stops sessions it started. End this one where it runs."},"timestamp":"2026-12-16T23:22:44.816Z"}
    """#

    /// PUT /api/sessions/sandbox-raynor/persona {personaId:null}, 409.
    static let personaStartedAs = #"""
    {"success":false,"error":{"code":"busy","message":"This session was started as Raynor, and stays Raynor until it ends."},"timestamp":"2026-12-16T23:22:44.828Z"}
    """#

    /// PUT /api/sessions/sandbox-nova/persona {personaId:null}, 200.
    static let personaRemoved = #"""
    {"success":true,"data":{"session":{"id":"sandbox-nova","agentId":"nova","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":"Correct the price of the oat milk","status":"waiting","startedAt":"2026-12-16T23:18:10.774Z","lastActivityAt":"2026-12-16T23:20:08.330Z","endedAt":null,"remoteUrl":null,"persona":null,"startedByAdjutant":false,"permissionMode":null}},"timestamp":"2026-12-16T23:22:44.854Z"}
    """#

    /// GET /api/prompts: two permission prompts of Uncle Bob's session, with Claude Code's "always"
    /// suggestions, and a question of the session that has Grace.
    static let prompts = #"""
    {"success":true,"data":[{"id":"9a213adc-1694-44cf-9c5a-780433674768","sessionId":"796c762c-ed9c-4998-8686-a84f793fba84","agentId":"uncle-bob","projectId":"2da33e23","projectName":"corner-shop","kind":"permission","toolName":"Bash","toolLabel":"Bash","summary":"rm -rf node_modules","description":"Remove node_modules directory","questions":[],"always":[{"index":0,"label":"Always allow Bash(rm -rf node_modules) in this project, for you"}],"permissionMode":"default","startedByAdjutant":true,"status":"pending","outcome":null,"createdAt":"2026-12-16T23:20:08.295Z","resolvedAt":null},{"id":"2a9bd03c-8205-4880-9520-9da07d0b694f","sessionId":"sandbox-nova","agentId":"grace","projectId":"2da33e23","projectName":"corner-shop","kind":"question","toolName":"AskUserQuestion","toolLabel":"AskUserQuestion","summary":"Which database should the shop use?","description":null,"questions":[{"question":"Which database should the shop use?","header":"Database","options":[{"label":"SQLite","description":"One file, nothing to run"},{"label":"Postgres","description":"A server, for more users"}],"multiSelect":false}],"always":[],"permissionMode":"default","startedByAdjutant":false,"status":"pending","outcome":null,"createdAt":"2026-12-16T23:20:08.331Z","resolvedAt":null},{"id":"98cbe828-466b-46fd-a3a8-64ca6ec53998","sessionId":"796c762c-ed9c-4998-8686-a84f793fba84","agentId":"uncle-bob","projectId":"2da33e23","projectName":"corner-shop","kind":"permission","toolName":"Bash","toolLabel":"Bash","summary":"touch made-by-mock.txt && ls","description":"Create a file and list the folder","questions":[],"always":[{"index":0,"label":"Always allow access to /Users/dev/code/shop for this session"},{"index":1,"label":"Accept edits from now on"}],"permissionMode":"default","startedByAdjutant":true,"status":"pending","outcome":null,"createdAt":"2026-12-16T23:22:44.896Z","resolvedAt":null}],"timestamp":"2026-12-16T23:22:44.913Z"}
    """#

    /// POST /api/prompts/:id/answer {choice:"always",index:1}, 200.
    static let answered = #"""
    {"success":true,"data":{"id":"98cbe828-466b-46fd-a3a8-64ca6ec53998","sessionId":"796c762c-ed9c-4998-8686-a84f793fba84","agentId":"uncle-bob","projectId":"2da33e23","projectName":"corner-shop","kind":"permission","toolName":"Bash","toolLabel":"Bash","summary":"touch made-by-mock.txt && ls","description":"Create a file and list the folder","questions":[],"always":[],"permissionMode":"default","startedByAdjutant":true,"status":"answered","outcome":"Allowed in Adjutant: Accept edits from now on","createdAt":"2026-12-16T23:22:44.896Z","resolvedAt":"2026-12-16T23:22:44.925Z"},"timestamp":"2026-12-16T23:22:44.926Z"}
    """#

    /// POST /api/prompts/:id/answer {choice:"allow"} after that, 409.
    static let answeredAlready = #"""
    {"success":false,"error":{"code":"CONFLICT","message":"This was settled already: Allowed in Adjutant: Accept edits from now on"},"timestamp":"2026-12-16T23:22:44.939Z"}
    """#

    /// The WebSocket, when Grace's session asked a question.
    static let livePromptCame = #"""
    {"type":"session_prompt","sessionPrompt":{"id":"76b6b550-16e5-477d-a682-c37840bfdb3c","sessionId":"sandbox-nova","agentId":"grace","projectId":"2da33e23","projectName":"corner-shop","kind":"question","toolName":"AskUserQuestion","toolLabel":"AskUserQuestion","summary":"Which database should the shop use?","description":null,"questions":[{"question":"Which database should the shop use?","header":"Database","options":[{"label":"SQLite","description":"One file, nothing to run"},{"label":"Postgres","description":"A server, for more users"}],"multiSelect":false}],"always":[],"permissionMode":"default","startedByAdjutant":false,"status":"pending","outcome":null,"createdAt":"2026-12-16T23:23:19.825Z","resolvedAt":null},"seq":13}
    """#

    /// The WebSocket, when that question was answered with a text of the user's own.
    static let livePromptAnswered = #"""
    {"type":"session_prompt","sessionPrompt":{"id":"76b6b550-16e5-477d-a682-c37840bfdb3c","sessionId":"sandbox-nova","agentId":"grace","projectId":"2da33e23","projectName":"corner-shop","kind":"question","toolName":"AskUserQuestion","toolLabel":"AskUserQuestion","summary":"Which database should the shop use?","description":null,"questions":[{"question":"Which database should the shop use?","header":"Database","options":[{"label":"SQLite","description":"One file, nothing to run"},{"label":"Postgres","description":"A server, for more users"}],"multiSelect":false}],"always":[],"permissionMode":"default","startedByAdjutant":false,"status":"answered","outcome":"Answered in Adjutant: A flat file","createdAt":"2026-12-16T23:23:19.825Z","resolvedAt":"2026-12-16T23:23:19.842Z"},"seq":14}
    """#

    /// The WebSocket, when nova's session was given Grace.
    static let liveSessionWithPersona = #"""
    {"type":"claude_session","claudeSession":{"id":"sandbox-nova","agentId":"grace","projectId":"2da33e23","projectName":"corner-shop","cwd":"/Users/me/adjutant/.sandbox/corner-shop","title":"Correct the price of the oat milk","status":"waiting","startedAt":"2026-12-16T23:18:10.774Z","lastActivityAt":"2026-12-16T23:23:19.824Z","endedAt":null,"remoteUrl":null,"persona":{"id":"46199fd5-91ec-4229-a960-76d308293150","name":"Grace"},"startedByAdjutant":false,"permissionMode":null},"seq":12}
    """#
}
