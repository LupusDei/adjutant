import Foundation
@testable import AdjutantKit

/// A pretend server for the task view models. It keeps tasks in memory and filters and
/// changes them the way the real one does. Everything runs on the main actor, so tests can
/// read and set its state freely.
@MainActor
final class FakeTaskServer {
    var tasks: [TaskItem] = []
    var projects: [(id: String, name: String)] = []
    var agents: [(name: String, status: String)] = []
    var cost = 0.0

    /// While set, every request fails with this message.
    var failure: String?
    var patchFailure: String?
    var deleteFailure: String?
    /// Run while a request is under way, before the server has answered.
    var onGet: () -> Void = {}
    var onPost: () -> Void = {}
    var onPatch: () -> Void = {}

    /// The query of every list request so far.
    private(set) var listQueries: [[String: String]] = []

    let client: APIClient = {
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        return APIClient(
            configuration: APIClientConfiguration(
                baseURL: URL(string: "http://test.local/api")!,
                retryPolicy: .none
            ),
            urlSessionConfiguration: session
        )
    }()

    func start() {
        MockURLProtocol.mockHandler = { request in
            try DispatchQueue.main.sync {
                try MainActor.assumeIsolated { try self.respond(to: request) }
            }
        }
    }

    func stop() {
        MockURLProtocol.mockHandler = nil
    }

    // MARK: - Routing

    private func respond(to request: URLRequest) throws -> (HTTPURLResponse, Data) {
        let url = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!
        let query = Dictionary(uniqueKeysWithValues: (url.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        // "/api/tasks/T-1" → ["tasks", "T-1"]
        let path = url.path.split(separator: "/").dropFirst().map(String.init)
        let method = request.httpMethod ?? "GET"
        if method == "GET" { onGet() }
        if method == "POST" { onPost() }
        if method == "PATCH" { onPatch() }

        if let message = failure
            ?? (method == "PATCH" ? patchFailure : nil)
            ?? (method == "DELETE" ? deleteFailure : nil) {
            return try reject(request, 500, message)
        }

        switch (method, path.first, path.count) {
        case ("GET", "projects", _):
            return try reply(request, projects.map {
                ["id": $0.id, "name": $0.name, "path": "/code/\($0.name)", "mode": "swarm", "createdAt": ""]
            })
        case ("GET", "agents", _):
            return try reply(request, agents.map {
                ["id": $0.name, "name": $0.name, "type": "agent", "status": $0.status]
            })
        case ("GET", "costs", _):
            let tokens = ["input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0]
            return try reply(request, [
                "taskId": path.last!, "totalCost": cost, "sessions": [Any](), "tokenBreakdown": tokens,
            ] as [String: Any])
        case ("GET", "tasks", 1):
            listQueries.append(query)
            return try reply(request, ["tasks": try list(query).map(json)])
        case ("POST", "tasks", _):
            return try reply(request, ["task": try json(add(body(of: request)))])
        default:
            return try respond(to: request, about: path.last!, method: method)
        }
    }

    private func respond(to request: URLRequest, about id: String, method: String) throws -> (HTTPURLResponse, Data) {
        guard let index = tasks.firstIndex(where: { $0.id == id }) else {
            return try reject(request, 404, "Task '\(id)' not found", code: "NOT_FOUND")
        }
        switch method {
        case "PATCH":
            patch(&tasks[index], with: body(of: request))
            return try reply(request, ["task": try json(tasks[index]), "cascaded": [Any]()])
        case "DELETE":
            tasks.removeAll { $0.id == id || $0.parentId == id }
            return try reply(request, ["id": id, "deletedIds": [id]])
        default:
            var detail = try json(tasks[index])
            detail["subtasks"] = try tasks.filter { $0.parentId == id }.map(json)
            return try reply(request, ["task": detail])
        }
    }

    // MARK: - Tasks

    private func list(_ query: [String: String]) -> [TaskItem] {
        let matches = tasks.filter { task in
            (query["status"] == "in_progress" ? task.status == .inProgress
                : (query["status"] == "done") == (task.status == .done))
                && (query["projectId"] ?? task.projectId) == task.projectId
        }
        return Array(matches.prefix(query["limit"].flatMap(Int.init) ?? 500))
    }

    private func add(_ body: [String: Any]) -> TaskItem {
        let task = TaskItem(
            id: "T-\(tasks.count + 100)",
            projectId: body["projectId"] as! String,
            parentId: body["parentId"] as? String,
            title: body["title"] as! String,
            priority: (body["priority"] as? String).flatMap(TaskItem.Priority.init) ?? .normal,
            assignee: body["assignee"] as? String,
            createdAt: "2026-12-15T21:06:58.719Z"
        )
        tasks.append(task)
        return task
    }

    private func patch(_ task: inout TaskItem, with body: [String: Any]) {
        if let title = body["title"] as? String { task.title = title }
        if let description = body["description"] as? String { task.description = description }
        if let status = body["status"] as? String { task.status = .init(rawValue: status)! }
        if let priority = body["priority"] as? String { task.priority = .init(rawValue: priority)! }
        if let assignee = body["assignee"] { task.assignee = assignee as? String }
    }

    // MARK: - JSON

    private func json(_ task: TaskItem) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(task)) as! [String: Any]
    }

    private func body(of request: URLRequest) -> [String: Any] {
        let data = MockURLProtocol.getBodyData(from: request) ?? Data()
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    private func reply(_ request: URLRequest, _ data: Any) throws -> (HTTPURLResponse, Data) {
        try MockURLProtocol.mockResponse(json: ["success": true, "data": data, "timestamp": ""])(request)
    }

    private func reject(
        _ request: URLRequest, _ status: Int, _ message: String, code: String = "INTERNAL_ERROR"
    ) throws -> (HTTPURLResponse, Data) {
        try MockURLProtocol.mockError(statusCode: status, code: code, message: message)(request)
    }
}

extension TaskItem {
    static func fixture(
        _ id: String,
        title: String? = nil,
        parentId: String? = nil,
        status: Status = .todo,
        assignee: String? = nil,
        completedAt: String? = nil
    ) -> TaskItem {
        TaskItem(
            id: id,
            projectId: "0e578d15",
            parentId: parentId,
            title: title ?? "Task \(id)",
            status: status,
            assignee: assignee,
            createdAt: "2026-12-15T21:06:58.719Z",
            completedAt: completedAt
        )
    }
}
