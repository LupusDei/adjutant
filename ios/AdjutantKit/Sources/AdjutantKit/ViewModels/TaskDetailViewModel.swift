import Combine
import Foundation

/// One task in full, with its subtasks.
@MainActor
public final class TaskDetailViewModel: ObservableObject {

    public let taskId: String

    /// Nil until it has loaded, and again if the task turns out to be deleted.
    @Published public private(set) var detail: TaskDetail?
    /// Why the latest load failed.
    @Published public private(set) var loadError: String?
    /// Why the latest change failed.
    @Published public private(set) var changeError: String?
    /// Agents that can take a task right now.
    @Published public private(set) var agents: [String] = []
    /// What the task and its subtasks have cost, in dollars. Nil until known.
    @Published public private(set) var cost: Double?
    /// The subtask added last, set once it is in the list. Lets the screen scroll to it.
    @Published public private(set) var lastAddedId: String?
    @Published private var projects: [Project] = []

    private let apiClient: APIClient
    private var latestLoad = 0
    /// Added, but not in the list yet.
    private var justAddedId: String?

    public init(taskId: String, apiClient: APIClient) {
        self.taskId = taskId
        self.apiClient = apiClient
    }

    /// The project the task belongs to. Nil until known.
    public var projectName: String? {
        projects.first { $0.id == detail?.task.projectId }?.name
    }

    // MARK: - Loading

    public func load() async {
        latestLoad += 1
        let thisLoad = latestLoad
        do {
            let detail = try await apiClient.getTask(id: taskId)
            guard thisLoad == latestLoad else { return }
            self.detail = detail
            loadError = nil
            pointOutAddedSubtask()
        } catch {
            guard thisLoad == latestLoad, !Task.isCancelled else { return }
            if Self.isNotFound(error) { detail = nil }
            loadError = TaskFormat.reason(for: error)
        }
    }

    /// Left to whichever load finishes: the server announces a new subtask too, so a second load
    /// often overtakes the one that adding it started.
    private func pointOutAddedSubtask() {
        guard let id = justAddedId else { return }
        justAddedId = nil
        if detail?.subtasks.contains(where: { $0.id == id }) == true { lastAddedId = id }
    }

    /// Loads who can take the task, its project's name and what it has cost. None of them is
    /// worth an error message.
    public func loadExtras() async {
        async let loadedAgents = try? apiClient.getAssignableAgents()
        async let loadedProjects = try? apiClient.getProjects()
        async let loadedCost = try? apiClient.getTaskCost(taskId: taskId)
        if let agents = await loadedAgents { self.agents = agents }
        if let projects = await loadedProjects { self.projects = projects }
        cost = await loadedCost?.totalCost
    }

    private static func isNotFound(_ error: Error) -> Bool {
        guard case .serverError(let answer)? = error as? APIClientError else { return false }
        return answer.code == ApiErrorCode.notFound.rawValue
    }

    // MARK: - Changing

    /// Changes this task, or the subtask `id`. Shows the change straight away, and puts it
    /// back if the server refuses.
    public func change(_ changes: TaskChanges, of id: String? = nil) async {
        let id = id ?? taskId
        changeError = nil
        let original = detail
        detail = detail?.applying(changes, to: id)
        do {
            try await apiClient.updateTask(id: id, changes)
        } catch {
            changeError = "\(id) was not changed. \(TaskFormat.reason(for: error))"
            detail = original
        }
        await load()
    }

    /// Throws when the text could not be saved, so the draft can stay on screen.
    public func save(title: String, description: String) async throws {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        try await apiClient.updateTask(id: taskId, TaskChanges(title: title, description: description))
        await load()
    }

    /// Throws when the subtask could not be added, so the draft can stay on screen.
    public func addSubtask(_ title: String) async throws {
        guard let projectId = detail?.task.projectId else { return }
        let added = try await apiClient.createTask(NewTask(projectId: projectId, title: title, parentId: taskId))
        justAddedId = added.id
        await load()
    }

    /// Returns whether the task is gone.
    public func delete() async -> Bool {
        changeError = nil
        do {
            try await apiClient.deleteTask(id: taskId)
            return true
        } catch {
            changeError = "\(taskId) was not deleted. \(TaskFormat.reason(for: error))"
            return false
        }
    }
}

private extension TaskDetail {
    func applying(_ changes: TaskChanges, to id: String) -> TaskDetail {
        var task = self.task
        var subtasks = self.subtasks
        if task.id == id { task.apply(changes) }
        for index in subtasks.indices where subtasks[index].id == id { subtasks[index].apply(changes) }
        return TaskDetail(task: task, subtasks: subtasks, parent: parent)
    }
}
