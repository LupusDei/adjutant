import Foundation

/// Who is around and what is being worked on, for the widget and the Live Activity.
public struct StatusGlance: Equatable, Sendable {
    /// Agents that are online: blocked ones first, then working, then idle.
    public let agents: [AgentSummary]
    /// The same tasks the Tasks tab shows as in progress.
    public let tasksInProgress: [TaskSummary]
    /// Completed within the last hour, newest first.
    public let recentlyCompleted: [TaskSummary]

    public init(agents: [AgentSummary], tasksInProgress: [TaskSummary], recentlyCompleted: [TaskSummary]) {
        self.agents = agents
        self.tasksInProgress = tasksInProgress
        self.recentlyCompleted = recentlyCompleted
    }
}

/// An agent, in brief.
public struct AgentSummary: Codable, Hashable, Sendable {
    public let name: String
    /// "working", "blocked" or "idle"
    public let status: String

    public init(name: String, status: String) {
        self.name = name
        self.status = status
    }

    /// Nil for an agent that is offline.
    init?(_ agent: CrewMember) {
        switch agent.status {
        case .blocked, .stuck: self.init(name: agent.name, status: "blocked")
        case .working: self.init(name: agent.name, status: "working")
        case .idle: self.init(name: agent.name, status: "idle")
        case .offline: return nil
        }
    }
}

/// A task, in brief.
public struct TaskSummary: Codable, Hashable, Sendable {
    /// One line is all there is room for, and a Live Activity's whole state has to stay
    /// under 4 KB.
    private static let maxTitleLength = 80

    public let id: String
    public let title: String
    public let assignee: String?

    public init(id: String, title: String, assignee: String?) {
        self.id = id
        self.title = title
        self.assignee = assignee
    }

    public init(_ task: TaskItem) {
        self.init(id: task.id, title: String(task.title.prefix(Self.maxTitleLength)), assignee: task.assignee)
    }
}

extension APIClient {
    public func getStatusGlance(now: Date = Date()) async throws -> StatusGlance {
        async let agents = getAgents()
        async let inProgress = listTasks(status: .inProgress, topLevelOnly: true)
        async let done = listTasks(status: .done, topLevelOnly: true, limit: 20)

        let summaries = try await agents.compactMap(AgentSummary.init)
        let anHourAgo = now.addingTimeInterval(-60 * 60)
        return StatusGlance(
            agents: ["blocked", "working", "idle"].flatMap { status in summaries.filter { $0.status == status } },
            tasksInProgress: try await inProgress.map(TaskSummary.init),
            recentlyCompleted: try await done
                .filter { ($0.completedDate ?? .distantPast) > anHourAgo }
                .map(TaskSummary.init)
        )
    }
}
