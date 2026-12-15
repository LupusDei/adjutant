import Foundation

// The task tracker's models. They mirror `backend/src/types/tasks.ts`, which is the
// source of truth for the shape.

/// One task. Named `TaskItem` because `Task` is Swift's unit of concurrent work.
public struct TaskItem: Codable, Identifiable, Hashable, Sendable {

    public enum Status: String, Codable, CaseIterable, Sendable {
        case todo
        case inProgress = "in_progress"
        case done
    }

    public enum Priority: String, Codable, CaseIterable, Sendable {
        case high
        case normal
        case low
    }

    /// Short id, e.g. `T-42`. Unique across projects and never reused.
    public let id: String
    public let projectId: String
    /// The task this one belongs to, or nil at the top level. Subtasks go one level deep.
    public let parentId: String?
    public var title: String
    /// Markdown. Empty when there is none.
    public var description: String
    public var status: Status
    public var priority: Priority
    /// An agent's name, `user` for the person using the app, or nil when nobody has it.
    public var assignee: String?
    /// `user` for the person using the app, otherwise an agent's name.
    public let createdBy: String
    public let createdAt: String
    public let updatedAt: String
    /// Nil until the task is done.
    public let completedAt: String?
    public let subtaskCount: Int
    public let subtaskDoneCount: Int

    public init(
        id: String,
        projectId: String,
        parentId: String? = nil,
        title: String,
        description: String = "",
        status: Status = .todo,
        priority: Priority = .normal,
        assignee: String? = nil,
        createdBy: String = "user",
        createdAt: String,
        updatedAt: String? = nil,
        completedAt: String? = nil,
        subtaskCount: Int = 0,
        subtaskDoneCount: Int = 0
    ) {
        self.id = id
        self.projectId = projectId
        self.parentId = parentId
        self.title = title
        self.description = description
        self.status = status
        self.priority = priority
        self.assignee = assignee
        self.createdBy = createdBy
        self.createdAt = createdAt
        self.updatedAt = updatedAt ?? createdAt
        self.completedAt = completedAt
        self.subtaskCount = subtaskCount
        self.subtaskDoneCount = subtaskDoneCount
    }

    // The task endpoints always send fractional seconds.
    private static let timestamps: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    public var createdDate: Date? {
        Self.timestamps.date(from: createdAt)
    }

    public var completedDate: Date? {
        completedAt.flatMap(Self.timestamps.date(from:))
    }
}

// MARK: - Detail

/// A task together with what its detail screen shows alongside it.
public struct TaskDetail: Decodable, Equatable, Sendable {
    public let task: TaskItem
    public let subtasks: [TaskItem]
    /// Set when the task is a subtask.
    public let parent: TaskParent?

    public init(task: TaskItem, subtasks: [TaskItem] = [], parent: TaskParent? = nil) {
        self.task = task
        self.subtasks = subtasks
        self.parent = parent
    }

    private enum CodingKeys: String, CodingKey {
        case subtasks, parent
    }

    /// The server sends the task's own fields next to `subtasks` and `parent`.
    public init(from decoder: Decoder) throws {
        task = try TaskItem(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        subtasks = try container.decode([TaskItem].self, forKey: .subtasks)
        parent = try container.decodeIfPresent(TaskParent.self, forKey: .parent)
    }
}

/// The task a subtask belongs to.
public struct TaskParent: Decodable, Equatable, Sendable {
    public let id: String
    public let title: String
    public let status: TaskItem.Status

    public init(id: String, title: String, status: TaskItem.Status) {
        self.id = id
        self.title = title
        self.status = status
    }
}

// MARK: - Requests

/// Which tasks to list. `open` is everything that is not done.
public enum TaskStatusFilter: String, Sendable {
    case open
    case todo
    case inProgress = "in_progress"
    case done
    case all
}

/// A task to add. The server fills in whatever is left out.
public struct NewTask: Encodable, Equatable, Sendable {
    public var projectId: String
    public var title: String
    public var description: String?
    public var priority: TaskItem.Priority?
    public var assignee: String?
    public var parentId: String?

    public init(
        projectId: String,
        title: String,
        description: String? = nil,
        priority: TaskItem.Priority? = nil,
        assignee: String? = nil,
        parentId: String? = nil
    ) {
        self.projectId = projectId
        self.title = title
        self.description = description
        self.priority = priority
        self.assignee = assignee
        self.parentId = parentId
    }
}

/// What to change on a task. Anything left out stays as it is.
public struct TaskChanges: Encodable, Equatable, Sendable {

    /// Spelled out because "don't touch it" and "take it off whoever has it" are different requests.
    public enum Assignment: Equatable, Sendable {
        case to(String)
        case nobody
    }

    public var title: String?
    public var description: String?
    public var status: TaskItem.Status?
    public var priority: TaskItem.Priority?
    public var assignment: Assignment?

    public init(
        title: String? = nil,
        description: String? = nil,
        status: TaskItem.Status? = nil,
        priority: TaskItem.Priority? = nil,
        assignment: Assignment? = nil
    ) {
        self.title = title
        self.description = description
        self.status = status
        self.priority = priority
        self.assignment = assignment
    }

    private enum CodingKeys: String, CodingKey {
        case title, description, status, priority, assignee
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(title, forKey: .title)
        try container.encodeIfPresent(description, forKey: .description)
        try container.encodeIfPresent(status, forKey: .status)
        try container.encodeIfPresent(priority, forKey: .priority)
        switch assignment {
        case .to(let name): try container.encode(name, forKey: .assignee)
        case .nobody: try container.encodeNil(forKey: .assignee)
        case nil: break
        }
    }
}

extension TaskItem {
    /// Makes the changes to this copy, to show them before the server has answered.
    mutating func apply(_ changes: TaskChanges) {
        if let title = changes.title { self.title = title }
        if let description = changes.description { self.description = description }
        if let status = changes.status { self.status = status }
        if let priority = changes.priority { self.priority = priority }
        switch changes.assignment {
        case .to(let name): assignee = name
        case .nobody: assignee = nil
        case nil: break
        }
    }
}
