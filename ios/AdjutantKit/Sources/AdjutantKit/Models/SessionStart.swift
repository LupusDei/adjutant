import Foundation

/// What the start sheet offers (`GET /api/sessions/start-options`): whether sessions can be
/// started now, and the personas.
public struct SessionStartOptions: Codable, Equatable, Sendable {
    public struct Claude: Codable, Equatable, Sendable {
        public let ready: Bool
        /// Why sessions can't be started now, in words for the user.
        public let problem: String?

        public init(ready: Bool, problem: String?) {
            self.ready = ready
            self.problem = problem
        }
    }

    public struct Persona: Codable, Equatable, Identifiable, Hashable, Sendable {
        /// A persona's newest conversation in one project.
        public struct Conversation: Codable, Equatable, Hashable, Sendable {
            public let projectId: String
            public let sessionId: String
            public let at: String

            public init(projectId: String, sessionId: String, at: String) {
                self.projectId = projectId
                self.sessionId = sessionId
                self.at = at
            }
        }

        public let id: String
        public let name: String
        public let description: String
        /// The name it goes by in Adjutant; nil until it was first used.
        public let agentId: String?
        /// The open session that has it now. A persona belongs to one open session at a time.
        public let sessionId: String?
        public let lastConversations: [Conversation]

        public init(
            id: String, name: String, description: String, agentId: String?, sessionId: String?,
            lastConversations: [Conversation]
        ) {
            self.id = id
            self.name = name
            self.description = description
            self.agentId = agentId
            self.sessionId = sessionId
            self.lastConversations = lastConversations
        }

        /// Whether another open session has it.
        public var isInUse: Bool { sessionId != nil }

        /// Its last conversation in a project, which a new session can continue.
        public func lastConversation(in projectId: String) -> Conversation? {
            lastConversations.first { $0.projectId == projectId }
        }
    }

    public let claude: Claude
    public let personas: [Persona]

    public init(claude: Claude, personas: [Persona]) {
        self.claude = claude
        self.personas = personas
    }
}

/// What `POST /api/sessions/start` takes.
public struct StartSessionRequest: Encodable, Equatable, Sendable {
    public let projectId: String
    public let personaId: String?
    public let permissionMode: SessionPermissionMode
    public let resume: Bool

    public init(projectId: String, personaId: String?, permissionMode: SessionPermissionMode, resume: Bool) {
        self.projectId = projectId
        self.personaId = personaId
        self.permissionMode = permissionMode
        self.resume = resume
    }

    private enum CodingKeys: String, CodingKey {
        case projectId, personaId, permissionMode, resume
    }

    /// `personaId` goes as null when there is none, as the server expects.
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(projectId, forKey: .projectId)
        try container.encode(personaId, forKey: .personaId)
        try container.encode(permissionMode, forKey: .permissionMode)
        try container.encode(resume, forKey: .resume)
    }
}

/// A started session, and whether it continues an earlier conversation.
public struct StartedSession: Decodable, Equatable, Sendable {
    public let session: ClaudeSession
    public let resumed: Bool
}

/// Why a session couldn't be started, stopped or given a persona, in plain words.
///
/// The server's message says what to do and names the folder, so it is shown as it is. These are
/// the same words without the folder, for an answer that has no message.
public enum SessionProblem {
    public static func message(for error: Error) -> String {
        guard let error = error as? APIClientError else { return error.localizedDescription }
        switch error {
        case .serverError(let apiError):
            let given = apiError.message.trimmingCharacters(in: .whitespacesAndNewlines)
            return given.isEmpty ? (message(forCode: apiError.code) ?? apiError.code) : given
        case .timeout:
            return "Adjutant didn't answer in time. The session may still be starting; pull to refresh the list."
        default:
            return error.localizedDescription
        }
    }

    /// Plain words for each `code` the session routes answer with, as the web app shows them.
    public static func message(forCode code: String) -> String? {
        let after = "Then start the session here again."
        switch code {
        case "logged_out":
            return "Claude Code isn't logged in on this Mac. Run `claude auth login` once in a terminal there. \(after)"
        case "remote_control_prompt":
            return "Claude Code asks once whether to turn on Remote Control. In a terminal on the Mac, run `claude --remote-control`, answer y and close it. \(after)"
        case "folder_trust":
            return "Claude Code asks once whether you trust the project's folder. In a terminal on the Mac, run `claude` in that folder, confirm that you trust it and close it. \(after)"
        case "bypass_prompt":
            return "Claude Code asks once whether you accept bypass mode, in which it asks nothing before it acts. In a terminal on the Mac, run `claude --permission-mode bypassPermissions`, accept and close it. \(after)"
        case "exited":
            return "Claude Code ended right after it started. Run `claude` in a terminal in the project's folder to see why."
        case "no_report":
            return "The session didn't report to Adjutant in time, so it was ended. Check that the Adjutant plugin is on for this project (`adjutant upgrade` in its folder), or run `claude` in a terminal there to see what it asks."
        case "busy":
            return "That persona is in another session already. Stop it, or take the persona from it, first."
        case "claude_missing":
            return "Claude Code isn't installed on this Mac, or Adjutant can't find it."
        case "tmux_missing":
            return "Adjutant runs the sessions it starts in tmux, which isn't installed. Install it with `brew install tmux`."
        case "not_found":
            return "That project, persona or session isn't there any more."
        case "not_started_here":
            return "Adjutant only stops sessions it started. End this one where it runs."
        default:
            return nil
        }
    }

    /// Whether the server refused because what was asked had already happened elsewhere.
    public static func isConflict(_ error: Error) -> Bool {
        guard let error = error as? APIClientError else { return false }
        switch error {
        case .serverError(let apiError): return apiError.code == "CONFLICT"
        case .httpError(let statusCode, _): return statusCode == 409
        default: return false
        }
    }
}
