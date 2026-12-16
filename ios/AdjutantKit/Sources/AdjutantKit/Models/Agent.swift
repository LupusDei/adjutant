import Foundation

/// A crew member (agent) in the system
public struct CrewMember: Codable, Identifiable, Equatable, Hashable {
    /// Unique identifier (e.g., "greenplace/Toast")
    public let id: String
    /// Display name
    public let name: String
    /// Agent type for icon/styling
    public let type: AgentType
    /// Current operational status
    public let status: CrewMemberStatus
    /// Associated project name (if any)
    public let project: String?
    /// Current task description (if working)
    public let currentTask: String?
    /// Number of unread messages
    public let unreadMail: Int?
    /// First unread message subject (for preview)
    public let firstSubject: String?
    /// Sender of first unread message (for preview)
    public let firstFrom: String?
    /// Current git branch
    public let branch: String?
    /// Session ID for linking to session chat
    public let sessionId: String?
    /// Session cost in dollars (from backend CostTracker)
    public let cost: Double?
    /// Estimated context window usage percentage (0-100)
    public let contextPercent: Double?
    /// Linked persona ID (nil if agent has no persona)
    public let personaId: String?
    /// Whether the agent runs in a terminal on the server's computer. The others are only connected,
    /// and Adjutant can't end them.
    public let injectable: Bool?

    public var canBeTerminated: Bool { injectable == true }

    public init(
        id: String,
        name: String,
        type: AgentType,
        status: CrewMemberStatus,
        project: String? = nil,
        currentTask: String? = nil,
        unreadMail: Int? = nil,
        firstSubject: String? = nil,
        firstFrom: String? = nil,
        branch: String? = nil,
        sessionId: String? = nil,
        cost: Double? = nil,
        contextPercent: Double? = nil,
        personaId: String? = nil,
        injectable: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.type = type
        self.status = status
        self.project = project
        self.currentTask = currentTask
        self.unreadMail = unreadMail
        self.firstSubject = firstSubject
        self.firstFrom = firstFrom
        self.branch = branch
        self.sessionId = sessionId
        self.cost = cost
        self.contextPercent = contextPercent
        self.personaId = personaId
        self.injectable = injectable
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, type, status, project, currentTask, unreadMail
        case firstSubject, firstFrom, branch, sessionId, cost, contextPercent, personaId, injectable
    }
}

/// Request to spawn a new agent session
public struct SpawnAgentRequest: Encodable {
    public let projectPath: String?
    public let projectId: String?
    public let callsign: String?
    public let personaId: String?

    public init(projectPath: String? = nil, projectId: String? = nil, callsign: String? = nil, personaId: String? = nil) {
        self.projectPath = projectPath
        self.projectId = projectId
        self.callsign = callsign
        self.personaId = personaId
    }
}

/// Response from spawning a new agent session
public struct SpawnAgentResponse: Codable {
    public let sessionId: String?
    public let callsign: String?
    public let projectPath: String?
    public let spawned: Bool
    public let personaId: String?
    public let personaName: String?
}
