import Foundation

/// A Claude Code session on the server's computer, as the plugin's hooks report it. Sessions are
/// started in the Claude apps or by Adjutant, which can also stop the ones it started. Writing to one
/// means writing to its agent: it gets the message when it next stops, or is woken if it is idle.
public struct ClaudeSession: Codable, Identifiable, Equatable, Hashable, Sendable {
    public enum Status: String, Codable, Sendable {
        case working
        /// It waits for the user, for example to allow a command.
        case waiting
        /// Done with the last prompt.
        case finished
        case ended
        /// One the app doesn't know yet.
        case unknown

        public init(from decoder: Decoder) throws {
            self = Status(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }

    /// Claude Code's session id.
    public let id: String
    /// The agent the session is in Adjutant: its chat, tasks and questions.
    public let agentId: String
    public let projectId: String?
    public let projectName: String?
    /// The folder it runs in.
    public let cwd: String
    /// The first prompt, until something better is known.
    public let title: String?
    public let status: Status
    public let startedAt: String
    public let lastActivityAt: String
    public let endedAt: String?
    /// Opens the session in the Claude app, while Remote Control is on for it.
    public let remoteUrl: String?
    /// The persona the session has taken on: its prompt, memories and chat.
    public let persona: SessionPersona?
    /// Whether Adjutant started it, and so can stop it.
    public let startedByAdjutant: Bool
    /// How it asks permission, when Adjutant started it.
    public let permissionMode: SessionPermissionMode?

    public init(
        id: String,
        agentId: String,
        projectId: String?,
        projectName: String?,
        cwd: String,
        title: String?,
        status: Status,
        startedAt: String,
        lastActivityAt: String,
        endedAt: String?,
        remoteUrl: String?,
        persona: SessionPersona? = nil,
        startedByAdjutant: Bool = false,
        permissionMode: SessionPermissionMode? = nil
    ) {
        self.id = id
        self.agentId = agentId
        self.projectId = projectId
        self.projectName = projectName
        self.cwd = cwd
        self.title = title
        self.status = status
        self.startedAt = startedAt
        self.lastActivityAt = lastActivityAt
        self.endedAt = endedAt
        self.remoteUrl = remoteUrl
        self.persona = persona
        self.startedByAdjutant = startedByAdjutant
        self.permissionMode = permissionMode
    }

    private enum CodingKeys: String, CodingKey {
        case id, agentId, projectId, projectName, cwd, title, status, startedAt, lastActivityAt, endedAt, remoteUrl
        case persona, startedByAdjutant, permissionMode
    }

    /// A server from before personas and starting sessions sends none of the last three.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        agentId = try container.decode(String.self, forKey: .agentId)
        projectId = try container.decodeIfPresent(String.self, forKey: .projectId)
        projectName = try container.decodeIfPresent(String.self, forKey: .projectName)
        cwd = try container.decode(String.self, forKey: .cwd)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        status = try container.decode(Status.self, forKey: .status)
        startedAt = try container.decode(String.self, forKey: .startedAt)
        lastActivityAt = try container.decode(String.self, forKey: .lastActivityAt)
        endedAt = try container.decodeIfPresent(String.self, forKey: .endedAt)
        remoteUrl = try container.decodeIfPresent(String.self, forKey: .remoteUrl)
        persona = try container.decodeIfPresent(SessionPersona.self, forKey: .persona)
        startedByAdjutant = try container.decodeIfPresent(Bool.self, forKey: .startedByAdjutant) ?? false
        permissionMode = try container.decodeIfPresent(SessionPermissionMode.self, forKey: .permissionMode)
    }

    public var isOpen: Bool { status != .ended }

    /// The project, or the folder when the session runs outside of every project.
    public var place: String {
        projectName ?? cwd.split(separator: "/").last.map(String.init) ?? cwd
    }

    public var remoteURL: URL? { remoteUrl.flatMap(URL.init(string:)) }

    /// Whether this one did something later than `other`.
    public func isNewer(than other: ClaudeSession) -> Bool {
        switch (ServerTime.date(from: lastActivityAt), ServerTime.date(from: other.lastActivityAt)) {
        case let (mine?, theirs?): return mine > theirs
        default: return lastActivityAt > other.lastActivityAt
        }
    }
}

/// The persona a session has taken on.
public struct SessionPersona: Codable, Equatable, Hashable, Sendable {
    public let id: String
    public let name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// How a session that Adjutant starts asks before Claude acts.
public enum SessionPermissionMode: String, Codable, CaseIterable, Identifiable, Sendable {
    /// Claude Code's default: it asks before it edits files or runs commands.
    case ask
    /// Claude decides most actions itself.
    case auto
    /// It never asks.
    case bypass

    public var id: String { rawValue }

    /// The words of the web app, so that both say the same.
    public var label: String {
        switch self {
        case .ask: return "ASK ME"
        case .auto: return "AUTO"
        case .bypass: return "BYPASS"
        }
    }

    public var explanation: String {
        switch self {
        case .ask: return "Claude asks before it edits files or runs commands. Answer here or in the Claude app."
        case .auto: return "Claude decides most actions itself and asks only about risky ones."
        case .bypass: return "Claude never asks. Only for a project where anything may run."
        }
    }
}
