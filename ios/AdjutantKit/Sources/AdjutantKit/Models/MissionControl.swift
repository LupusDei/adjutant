import Foundation

// What Mission Control draws, from `GET /api/overview/projects`. These mirror
// `backend/src/types/overview-projects.ts`. Percentages run from 0 to 100; activity
// levels run from 0 to just under 1.

/// Every project's state plus totals, in one response.
public struct OverviewProjectsResponse: Codable, Equatable {
    public let projects: [ProjectStreamRollup]
    public let totals: PortfolioTotals

    public init(projects: [ProjectStreamRollup], totals: PortfolioTotals) {
        self.projects = projects
        self.totals = totals
    }
}

// MARK: - Project

/// One project's stream on the map.
public struct ProjectStreamRollup: Codable, Equatable, Identifiable {
    public let projectId: String
    public let name: String
    /// Progress across everything under way, weighted by subtasks. 0 when nothing is.
    public let completionPercent: Double
    /// Open work not started yet. A task with open subtasks counts as those subtasks.
    public let tasksTodo: Int
    /// Open work under way, counted the same way.
    public let tasksInProgress: Int
    public let agents: [ProjectAgent]
    /// Every agent on the project, whatever its status.
    public let agentCount: Int
    /// As sent by the server. Use ``statusKind`` to branch on it.
    public let status: String
    /// Top-level tasks in progress, furthest along first.
    public let activeTasks: [ActiveTaskRollup]
    /// How busy the project is. Drives the map's heat.
    public let activityLevel: Double

    public var id: String { projectId }
    public var statusKind: ProjectRollupStatus { ProjectRollupStatus(serverValue: status) }

    public init(
        projectId: String,
        name: String,
        completionPercent: Double = 0,
        tasksTodo: Int = 0,
        tasksInProgress: Int = 0,
        agents: [ProjectAgent] = [],
        agentCount: Int? = nil,
        status: String = ProjectRollupStatus.onTrack.rawValue,
        activeTasks: [ActiveTaskRollup] = [],
        activityLevel: Double = 0
    ) {
        self.projectId = projectId
        self.name = name
        self.completionPercent = completionPercent
        self.tasksTodo = tasksTodo
        self.tasksInProgress = tasksInProgress
        self.agents = agents
        self.agentCount = agentCount ?? agents.count
        self.status = status
        self.activeTasks = activeTasks
        self.activityLevel = activityLevel
    }
}

// MARK: - Active task

/// A top-level task in progress, drawn as a node on its project's stream.
public struct ActiveTaskRollup: Codable, Equatable, Identifiable {
    public let id: String
    public let title: String
    /// Subtasks done. 0 for a task without subtasks, until it is finished.
    public let completionPercent: Double
    public let subtasksDone: Int
    public let subtasksTotal: Int
    /// Agents on the task or on one of its open subtasks.
    public let agents: [ProjectAgent]
    public let activityLevel: Double
    /// As sent by the server. Use ``statusKind`` to branch on it.
    public let status: String

    public var statusKind: ProjectRollupStatus { ProjectRollupStatus(serverValue: status) }

    public init(
        id: String,
        title: String,
        completionPercent: Double = 0,
        subtasksDone: Int = 0,
        subtasksTotal: Int = 0,
        agents: [ProjectAgent] = [],
        activityLevel: Double = 0,
        status: String = ProjectRollupStatus.onTrack.rawValue
    ) {
        self.id = id
        self.title = title
        self.completionPercent = completionPercent
        self.subtasksDone = subtasksDone
        self.subtasksTotal = subtasksTotal
        self.agents = agents
        self.activityLevel = activityLevel
        self.status = status
    }
}

// MARK: - Status

/// How a project or task is doing.
public enum ProjectRollupStatus: String, Equatable, CaseIterable {
    case onTrack = "on_track"
    case needsInput = "needs_input"
    case blocked = "blocked"
    /// A status this version of the app does not know.
    case unknown

    init(serverValue: String) {
        self = ProjectRollupStatus(rawValue: serverValue) ?? .unknown
    }
}

// MARK: - Agent

/// An agent's marker on the map.
public struct ProjectAgent: Codable, Equatable, Identifiable {
    public let id: String
    /// "working", "idle", "blocked", "stuck" or "offline"
    public let status: String

    public init(id: String, status: String) {
        self.id = id
        self.status = status
    }
}

// MARK: - Totals

/// Totals across the projects in the response, for the map's header.
public struct PortfolioTotals: Codable, Equatable {
    public let projects: Int
    /// Agents that are not offline.
    public let agentsActive: Int
    public let tasksTodo: Int
    public let tasksInProgress: Int
    /// Projects whose status is blocked.
    public let blocked: Int
    /// Projects waiting for an answer.
    public let needsInput: Int
    /// Mean completion of the projects with work under way. 0 when there are none.
    public let completionPercent: Double

    public init(
        projects: Int,
        agentsActive: Int,
        tasksTodo: Int,
        tasksInProgress: Int,
        blocked: Int,
        needsInput: Int,
        completionPercent: Double
    ) {
        self.projects = projects
        self.agentsActive = agentsActive
        self.tasksTodo = tasksTodo
        self.tasksInProgress = tasksInProgress
        self.blocked = blocked
        self.needsInput = needsInput
        self.completionPercent = completionPercent
    }
}
