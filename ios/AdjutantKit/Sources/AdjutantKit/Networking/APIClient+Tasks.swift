import Foundation

// MARK: - Task Endpoints

private struct TaskListPayload: Decodable {
    let tasks: [TaskItem]
}

private struct TaskPayload: Decodable {
    let task: TaskItem
}

private struct TaskDetailPayload: Decodable {
    let task: TaskDetail
}

extension APIClient {
    /// Lists tasks. The server orders them: in progress, then to do, then most recently finished.
    ///
    /// - Parameters:
    ///   - projectId: Limit to one project. Nil lists every project's tasks.
    ///   - assignee: Limit to one agent's tasks, or `user` for your own.
    ///   - topLevelOnly: Leave subtasks out.
    ///   - search: Match against title, description and id.
    ///   - limit: The server returns at most 500 unless told otherwise.
    public func listTasks(
        projectId: String? = nil,
        status: TaskStatusFilter = .open,
        assignee: String? = nil,
        topLevelOnly: Bool = false,
        search: String? = nil,
        limit: Int? = nil
    ) async throws -> [TaskItem] {
        var query = [URLQueryItem(name: "status", value: status.rawValue)]
        if let projectId { query.append(URLQueryItem(name: "projectId", value: projectId)) }
        if let assignee { query.append(URLQueryItem(name: "assignee", value: assignee)) }
        if topLevelOnly { query.append(URLQueryItem(name: "parentId", value: "none")) }
        if let search { query.append(URLQueryItem(name: "q", value: search)) }
        if let limit { query.append(URLQueryItem(name: "limit", value: String(limit))) }

        let payload: TaskListPayload = try await requestWithEnvelope(.get, path: "/tasks", queryItems: query)
        return payload.tasks
    }

    /// One task with its subtasks and parent.
    public func getTask(id: String) async throws -> TaskDetail {
        let payload: TaskDetailPayload = try await requestWithEnvelope(.get, path: "/tasks/\(id)")
        return payload.task
    }

    /// Adds a task.
    ///
    /// Never retried: a request that timed out may have reached the server, and sending
    /// it again would add the task twice.
    @discardableResult
    public func createTask(_ task: NewTask) async throws -> TaskItem {
        let payload: TaskPayload = try await requestWithEnvelope(
            .post, path: "/tasks", body: task, retryPolicy: RetryPolicy.none
        )
        return payload.task
    }

    /// Changes a task. The server may move its parent or subtasks along with it (finishing
    /// a task finishes its subtasks), so load the list again afterwards.
    @discardableResult
    public func updateTask(id: String, _ changes: TaskChanges) async throws -> TaskItem {
        let payload: TaskPayload = try await requestWithEnvelope(.patch, path: "/tasks/\(id)", body: changes)
        return payload.task
    }

    /// Deletes a task and its subtasks for good.
    public func deleteTask(id: String) async throws {
        let _: EmptyResponse = try await requestWithEnvelope(.delete, path: "/tasks/\(id)")
    }

    /// Names of the agents a task can be handed to right now, in alphabetical order.
    public func getAssignableAgents() async throws -> [String] {
        try await getAgents()
            .filter { $0.status != .offline }
            .map(\.name)
            .sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }
}
