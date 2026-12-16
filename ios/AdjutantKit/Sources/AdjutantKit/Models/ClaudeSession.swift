import Foundation

/// A Claude Code session on the server's computer, as the plugin's hooks report it. Sessions are
/// started and stopped in the Claude apps. Writing to one means writing to its agent: it gets the
/// message when it next stops, or is woken if it is idle.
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
        remoteUrl: String?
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
