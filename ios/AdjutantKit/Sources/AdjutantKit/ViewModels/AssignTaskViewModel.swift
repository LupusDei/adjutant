import Combine
import Foundation

/// Hands one agent a task that nobody has yet.
@MainActor
public final class AssignTaskViewModel: ObservableObject {

    public let agent: String

    /// Open tasks without an assignee, the most pressing first.
    @Published public private(set) var tasks: [TaskItem] = []
    @Published public private(set) var isLoading = true
    /// Why the latest load or assignment failed.
    @Published public private(set) var error: String?
    @Published private var projects: [Project] = []

    private let apiClient: APIClient

    public init(agent: String, apiClient: APIClient) {
        self.agent = agent
        self.apiClient = apiClient
    }

    /// The name of the project a task belongs to, if it is known.
    public func projectName(of task: TaskItem) -> String? {
        projects.first { $0.id == task.projectId }?.name
    }

    public func load() async {
        async let loadedProjects = try? apiClient.getProjects()
        do {
            tasks = try await apiClient.listTasks().filter { $0.assignee == nil }
            projects = await loadedProjects ?? []
            error = nil
        } catch {
            self.error = "Tasks could not be loaded. \(TaskFormat.reason(for: error))"
        }
        isLoading = false
    }

    /// Returns whether the agent has the task now.
    public func assign(_ id: String) async -> Bool {
        do {
            try await apiClient.updateTask(id: id, TaskChanges(assignment: .to(agent)))
            return true
        } catch {
            self.error = "\(id) was not assigned. \(TaskFormat.reason(for: error))"
            return false
        }
    }
}
