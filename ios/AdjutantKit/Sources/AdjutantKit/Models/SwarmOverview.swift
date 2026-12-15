import Foundation

// MARK: - Global Overview Response

/// Agents, projects and unread messages across every project, from GET /api/overview.
public struct GlobalOverviewResponse: Codable, Equatable {
    public let projects: [ProjectSummary]
    public let agents: [AgentOverview]
    public let unreadMessages: [OverviewUnreadSummary]

    public init(
        projects: [ProjectSummary],
        agents: [AgentOverview],
        unreadMessages: [OverviewUnreadSummary] = []
    ) {
        self.projects = projects
        self.agents = agents
        self.unreadMessages = unreadMessages
    }
}

// MARK: - Unread Message Summary

/// Unread messages from a single agent for the overview widget.
public struct OverviewUnreadSummary: Codable, Equatable, Identifiable {
    public let agentId: String
    public let unreadCount: Int
    public let latestBody: String
    public let latestCreatedAt: String

    public var id: String { agentId }

    public init(agentId: String, unreadCount: Int, latestBody: String, latestCreatedAt: String) {
        self.agentId = agentId
        self.unreadCount = unreadCount
        self.latestBody = latestBody
        self.latestCreatedAt = latestCreatedAt
    }
}

// MARK: - Project Summary

/// Lightweight project identity for the overview header.
public struct ProjectSummary: Identifiable, Equatable {
    public let id: String
    public let name: String
    public let path: String

    public init(id: String, name: String, path: String) {
        self.id = id
        self.name = name
        self.path = path
    }
}

extension ProjectSummary: Decodable {
    enum CodingKeys: String, CodingKey {
        case id, name, path, active
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try container.decode(String.self, forKey: .id)
        self.name = try container.decode(String.self, forKey: .name)
        self.path = try container.decode(String.self, forKey: .path)
        // active field removed from backend — decode and discard for compatibility
        _ = try container.decodeIfPresent(Bool.self, forKey: .active)
    }
}

extension ProjectSummary: Encodable {
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(name, forKey: .name)
        try container.encode(path, forKey: .path)
    }
}

// MARK: - Agent Overview

/// An agent on the overview: its status and what it is doing.
public struct AgentOverview: Codable, Identifiable, Equatable {
    public let id: String
    public let name: String
    /// Agent status: "working", "idle", "blocked", or "offline"
    public let status: String
    /// Associated project name (if any)
    public let project: String?
    /// What the agent says it is working on
    public let currentTask: String?
    public let unreadCount: Int
    public let sessionId: String?
    /// Current session cost in dollars (nil if no cost data)
    public let cost: Double?
    /// Context window usage percentage (nil if no context data)
    public let contextPercent: Double?
    /// Linked persona ID (nil if agent has no persona)
    public let personaId: String?
    /// Persona source: "hand-crafted" or "self-generated" (nil if no persona)
    public let personaSource: String?

    public init(
        id: String,
        name: String,
        status: String,
        project: String? = nil,
        currentTask: String? = nil,
        unreadCount: Int = 0,
        sessionId: String? = nil,
        cost: Double? = nil,
        contextPercent: Double? = nil,
        personaId: String? = nil,
        personaSource: String? = nil
    ) {
        self.id = id
        self.name = name
        self.status = status
        self.project = project
        self.currentTask = currentTask
        self.unreadCount = unreadCount
        self.sessionId = sessionId
        self.cost = cost
        self.contextPercent = contextPercent
        self.personaId = personaId
        self.personaSource = personaSource
    }
}
