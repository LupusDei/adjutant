import Combine
import Foundation

/// A list of tasks, and what you can do to them.
///
/// The server decides which tasks match and in what order. Nothing is sorted here.
@MainActor
public final class TasksViewModel: ObservableObject {

    /// Which tasks to show.
    public struct Filter: Equatable, Sendable {
        /// Nil shows every project.
        public var projectId: String?
        /// Nil shows everyone's tasks, and those nobody has.
        public var assignee: String?
        public var search = ""

        /// Whether something besides the project narrows the list.
        public var isActive: Bool { assignee != nil || !searchTerm.isEmpty }

        var searchTerm: String { search.trimmingCharacters(in: .whitespaces) }
    }

    /// A task being written.
    public struct Draft: Equatable, Sendable {
        public var title: String
        public var priority: TaskItem.Priority
        public var assignee: String?
        /// Where the task goes while every project is showing.
        public var projectId: String?

        public init(
            title: String = "",
            priority: TaskItem.Priority = .normal,
            assignee: String? = nil,
            projectId: String? = nil
        ) {
            self.title = title
            self.priority = priority
            self.assignee = assignee
            self.projectId = projectId
        }

        public var isReady: Bool { !trimmedTitle.isEmpty }

        var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    /// Finished tasks pile up, so they load a page at a time.
    public static let donePageSize = 30

    private static let projectKey = "tasks.projectId"
    private static let searchDelay = Duration.milliseconds(250)

    @Published public var filter: Filter {
        didSet { defaults?.set(filter.projectId, forKey: Self.projectKey) }
    }
    @Published private var tasks: [TaskItem] = []
    @Published public private(set) var hasMoreDone = false
    /// True until the first answer for the current project.
    @Published public private(set) var isLoading = true
    /// Why the latest load failed. What was showing stays.
    @Published public private(set) var loadError: String?
    /// Why the latest change failed.
    @Published public private(set) var changeError: String?

    /// Kept here rather than in the view, so switching tabs loses nothing.
    @Published public var draft = Draft() {
        didSet { if draft != oldValue { draftError = nil } }
    }
    /// Why the draft was not added.
    @Published public private(set) var draftError: String?
    @Published public private(set) var isAdding = false
    /// The task added last, set once it is in the list. Lets the list scroll to it.
    @Published public private(set) var lastAddedId: String?

    @Published public private(set) var projects: [Project] = []
    /// Agents that can take a task right now.
    @Published public private(set) var agents: [String] = []

    /// Asked for each time, because the app replaces its client when you switch servers.
    private let apiClient: () -> APIClient
    private let defaults: UserDefaults?
    private var loadedFilter: Filter?
    private var doneLimit = donePageSize
    private var latestLoad = 0
    /// Added, but not in the list yet.
    private var justAddedId: String?

    /// The Tasks tab. It remembers the chosen project between launches.
    public init(apiClient: @escaping () -> APIClient, defaults: UserDefaults = .standard) {
        self.apiClient = apiClient
        self.defaults = defaults
        filter = Filter(projectId: defaults.string(forKey: Self.projectKey))
    }

    /// One person's tasks, in every project.
    public init(assignee: String, apiClient: @escaping () -> APIClient) {
        self.apiClient = apiClient
        defaults = nil
        filter = Filter(assignee: assignee)
    }

    public var isEmpty: Bool { tasks.isEmpty }

    public func tasks(_ status: TaskItem.Status) -> [TaskItem] {
        tasks.filter { $0.status == status }
    }

    // MARK: - Loading

    /// Loads what the current filter asks for. Waits a moment after each keystroke in the
    /// search field; cancel the task when the filter changes again.
    public func applyFilter() async {
        if let loadedFilter, loadedFilter.search != filter.search {
            try? await Task.sleep(for: Self.searchDelay)
            if Task.isCancelled { return }
        }
        await load()
    }

    public func load() async {
        let filter = self.filter
        if filter.projectId != loadedFilter?.projectId { forgetTasks() }
        loadedFilter = filter
        let limit = doneLimit
        latestLoad += 1
        let thisLoad = latestLoad

        do {
            async let open = fetch(filter, status: .open)
            // One more than a page tells us whether there are others.
            async let done = fetch(filter, status: .done, limit: limit + 1)
            let (openTasks, doneTasks) = try await (open, done)
            guard thisLoad == latestLoad else { return }
            tasks = openTasks + doneTasks.prefix(limit)
            hasMoreDone = doneTasks.count > limit
            loadError = nil
            pointOutAddedTask()
        } catch {
            guard thisLoad == latestLoad, !Task.isCancelled else { return }
            loadError = "Tasks could not be loaded. \(TaskFormat.reason(for: error))"
        }
        isLoading = false
    }

    /// Unfiltered, the list shows top-level tasks and how far their subtasks are. A filter
    /// reaches into subtasks, because that is usually where an agent's own work is.
    private func fetch(_ filter: Filter, status: TaskStatusFilter, limit: Int? = nil) async throws -> [TaskItem] {
        try await apiClient().listTasks(
            projectId: filter.projectId,
            status: status,
            assignee: filter.assignee,
            topLevelOnly: !filter.isActive,
            search: filter.searchTerm.isEmpty ? nil : filter.searchTerm,
            limit: limit
        )
    }

    /// Left to whichever load finishes: the server announces a new task too, so a second load
    /// often overtakes the one that adding it started.
    private func pointOutAddedTask() {
        guard let id = justAddedId else { return }
        justAddedId = nil
        if tasks.contains(where: { $0.id == id }) { lastAddedId = id }
    }

    private func forgetTasks() {
        tasks = []
        hasMoreDone = false
        doneLimit = Self.donePageSize
        isLoading = true
        loadError = nil
    }

    public func showMoreDone() async {
        doneLimit += Self.donePageSize
        await load()
    }

    /// Loads the projects and agents to choose from. Without an answer, the old choices stay.
    public func loadChoices() async {
        async let loadedProjects = try? apiClient().getProjects()
        async let loadedAgents = try? apiClient().getAssignableAgents()

        if let projects = await loadedProjects {
            self.projects = projects
            if let chosen = filter.projectId, !projects.contains(where: { $0.id == chosen }) {
                filter.projectId = nil
            }
        }
        if let agents = await loadedAgents { self.agents = agents }
    }

    // MARK: - Adding

    /// Makes the draft a task and clears it. If that fails, the draft stays.
    public func addDraft() async {
        guard draft.isReady, !isAdding else { return }
        guard let projectId = filter.projectId ?? draft.projectId else {
            draftError = "Choose a project for this task."
            return
        }

        isAdding = true
        defer { isAdding = false }
        let sent = draft
        let added: TaskItem
        do {
            added = try await apiClient().createTask(NewTask(
                projectId: projectId,
                title: sent.trimmedTitle,
                priority: sent.priority,
                assignee: sent.assignee
            ))
            if draft == sent { draft = Draft(projectId: sent.projectId) }
        } catch {
            draftError = "The task was not added. \(TaskFormat.reason(for: error))"
            return
        }
        justAddedId = added.id
        await load()
    }

    // MARK: - Changing

    /// Shows the change straight away, and puts it back if the server refuses.
    public func change(_ id: String, _ changes: TaskChanges) async {
        changeError = nil
        let index = tasks.firstIndex { $0.id == id }
        let original = index.map { tasks[$0] }
        if let index { tasks[index].apply(changes) }
        do {
            try await apiClient().updateTask(id: id, changes)
        } catch {
            changeError = "\(id) was not changed. \(TaskFormat.reason(for: error))"
            if let original, let index = tasks.firstIndex(where: { $0.id == id }) { tasks[index] = original }
        }
        await load()
    }

    public func delete(_ id: String) async {
        changeError = nil
        do {
            try await apiClient().deleteTask(id: id)
            tasks.removeAll { $0.id == id }
        } catch {
            changeError = "\(id) was not deleted. \(TaskFormat.reason(for: error))"
        }
        await load()
    }
}
