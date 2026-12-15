import Foundation

/// Who has how much to do.
public struct TaskWorkload {
    private let tasksByAssignee: [String: [TaskItem]]

    /// Tasks in progress, whoever has them. Subtasks count as part of their task.
    public let inProgressCount: Int

    /// - Parameter openTasks: In the server's order, so the most pressing come first.
    public init(openTasks: [TaskItem] = []) {
        tasksByAssignee = Dictionary(grouping: openTasks.filter { $0.assignee != nil }) { $0.assignee! }
        inProgressCount = openTasks.filter { $0.status == .inProgress && $0.parentId == nil }.count
    }

    public func openCount(for name: String) -> Int {
        tasksByAssignee[name]?.count ?? 0
    }

    /// What someone is working on right now.
    public func currentTask(of name: String) -> TaskItem? {
        tasksByAssignee[name]?.first { $0.status == .inProgress }
    }
}
