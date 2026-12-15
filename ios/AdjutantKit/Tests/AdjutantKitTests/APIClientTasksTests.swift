import XCTest
@testable import AdjutantKit

/// The task endpoints: what each call sends, and what it makes of the answer.
final class APIClientTasksTests: XCTestCase {

    private var requests: [URLRequest] = []

    override func tearDown() {
        MockURLProtocol.mockHandler = nil
        requests = []
    }

    // MARK: - Helpers

    private func makeClient(retryPolicy: RetryPolicy = .none) -> APIClient {
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        let configuration = APIClientConfiguration(
            baseURL: URL(string: "http://test.local/api")!,
            retryPolicy: retryPolicy
        )
        return APIClient(configuration: configuration, urlSessionConfiguration: session)
    }

    /// Answers every request with `data`, and records the request.
    private func respond(with data: Any) {
        record(then: MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": data,
            "timestamp": "2026-12-15T21:09:11.095Z",
        ]))
    }

    private func record(then handler: @escaping MockURLProtocol.MockHandler) {
        MockURLProtocol.mockHandler = { [self] request in
            requests.append(request)
            return try handler(request)
        }
    }

    private func sentQuery() throws -> [String: String] {
        let url = try XCTUnwrap(requests.first?.url)
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
    }

    private func sentBody() throws -> NSDictionary {
        let request = try XCTUnwrap(requests.first)
        let data = try XCTUnwrap(MockURLProtocol.getBodyData(from: request))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? NSDictionary)
    }

    /// One task exactly as the server sends it.
    private static func taskJSON(id: String = "T-139", status: String = "in_progress") -> [String: Any] {
        [
            "id": id,
            "projectId": "0e578d15",
            "parentId": NSNull(),
            "title": "Fix the questions badge, which only updates after a reload",
            "description": "",
            "status": status,
            "priority": "high",
            "assignee": "nova",
            "createdBy": "user",
            "createdAt": "2026-12-15T21:06:58.728Z",
            "updatedAt": "2026-12-15T21:06:58.729Z",
            "completedAt": NSNull(),
            "subtaskCount": 0,
            "subtaskDoneCount": 0,
        ]
    }

    // MARK: - List

    func testListReturnsTasksInServerOrder() async throws {
        respond(with: ["tasks": [Self.taskJSON(id: "T-2"), Self.taskJSON(id: "T-1")], "total": 2])

        let tasks = try await makeClient().listTasks()

        XCTAssertEqual(tasks.map(\.id), ["T-2", "T-1"])
        XCTAssertEqual(requests.first?.httpMethod, "GET")
        XCTAssertEqual(requests.first?.url?.path, "/api/tasks")
    }

    func testListAsksForOpenTasksEverywhereByDefault() async throws {
        respond(with: ["tasks": [], "total": 0])

        _ = try await makeClient().listTasks()

        XCTAssertEqual(try sentQuery(), ["status": "open"])
    }

    func testListSendsEveryFilter() async throws {
        respond(with: ["tasks": [], "total": 0])

        _ = try await makeClient().listTasks(
            projectId: "0e578d15",
            status: .inProgress,
            assignee: "raynor",
            topLevelOnly: true,
            search: "badge & more",
            limit: 31
        )

        XCTAssertEqual(try sentQuery(), [
            "projectId": "0e578d15",
            "status": "in_progress",
            "assignee": "raynor",
            "parentId": "none",
            "q": "badge & more",
            "limit": "31",
        ])
    }

    func testListThrowsWhenTheServerFails() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 500, code: "INTERNAL_ERROR", message: "Something broke"
        )

        await assertThrows { _ = try await self.makeClient().listTasks() }
    }

    // MARK: - Detail

    func testGetTaskReturnsItsDetail() async throws {
        var json = Self.taskJSON()
        json["subtasks"] = [Self.taskJSON(id: "T-140")]
        json["parent"] = NSNull()
        respond(with: ["task": json])

        let detail = try await makeClient().getTask(id: "T-139")

        XCTAssertEqual(requests.first?.url?.path, "/api/tasks/T-139")
        XCTAssertEqual(detail.task.id, "T-139")
        XCTAssertEqual(detail.subtasks.map(\.id), ["T-140"])
    }

    func testGetTaskReportsAMissingTaskInTheServersWords() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 404, code: "NOT_FOUND", message: "Task 'T-99999' not found"
        )

        do {
            _ = try await makeClient().getTask(id: "T-99999")
            XCTFail("Expected an error")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("Task 'T-99999' not found"))
        }
    }

    // MARK: - Create

    func testCreatePostsTheNewTask() async throws {
        respond(with: ["task": Self.taskJSON(id: "T-150", status: "todo")])

        let task = try await makeClient().createTask(NewTask(projectId: "0e578d15", title: "Fixture"))

        XCTAssertEqual(task.id, "T-150")
        XCTAssertEqual(requests.first?.httpMethod, "POST")
        XCTAssertEqual(requests.first?.url?.path, "/api/tasks")
        XCTAssertEqual(try sentBody(), ["projectId": "0e578d15", "title": "Fixture"])
    }

    /// A request that timed out may still have reached the server, so trying again could add the task twice.
    func testCreateIsNotRetried() async {
        record(then: MockURLProtocol.mockNetworkError(.timedOut))
        let client = makeClient(retryPolicy: RetryPolicy(maxAttempts: 3, baseDelay: 0.001))

        await assertThrows { _ = try await client.createTask(NewTask(projectId: "0e578d15", title: "Once")) }

        XCTAssertEqual(requests.count, 1)
    }

    // MARK: - Update

    func testUpdatePatchesOnlyTheChanges() async throws {
        respond(with: ["task": Self.taskJSON(status: "done"), "cascaded": []])

        let task = try await makeClient().updateTask(id: "T-139", TaskChanges(status: .done))

        XCTAssertEqual(task.status, .done)
        XCTAssertEqual(requests.first?.httpMethod, "PATCH")
        XCTAssertEqual(requests.first?.url?.path, "/api/tasks/T-139")
        XCTAssertEqual(try sentBody(), ["status": "done"])
    }

    func testUpdateThrowsWhenTheServerRefuses() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 400, code: "VALIDATION_ERROR", message: "title: title is required"
        )

        await assertThrows { try await self.makeClient().updateTask(id: "T-139", TaskChanges(title: "")) }
    }

    // MARK: - Delete

    func testDeleteRemovesTheTask() async throws {
        respond(with: ["id": "T-150", "deletedIds": ["T-150", "T-151"]])

        try await makeClient().deleteTask(id: "T-150")

        XCTAssertEqual(requests.first?.httpMethod, "DELETE")
        XCTAssertEqual(requests.first?.url?.path, "/api/tasks/T-150")
    }

    func testDeleteThrowsWhenTheTaskIsGone() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 404, code: "NOT_FOUND", message: "Task 'T-150' not found"
        )

        await assertThrows { try await self.makeClient().deleteTask(id: "T-150") }
    }

    // MARK: - Cost

    func testTaskCostDecodesSessions() async throws {
        respond(with: [
            "taskId": "T-134",
            "totalCost": 1.25,
            "sessions": [[
                "sessionId": "s-1",
                "cost": 1.25,
                "tokens": ["input": 10, "output": 20, "cacheRead": 30, "cacheWrite": 40],
            ]],
            "tokenBreakdown": ["input": 10, "output": 20, "cacheRead": 30, "cacheWrite": 40],
        ])

        let cost = try await makeClient().getTaskCost(taskId: "T-134")

        XCTAssertEqual(requests.first?.url?.path, "/api/costs/by-task/T-134")
        XCTAssertEqual(cost.taskId, "T-134")
        XCTAssertEqual(cost.totalCost, 1.25)
        XCTAssertEqual(cost.sessions.count, 1)
    }

    func testTaskCostIsZeroWhenNothingWasRecorded() async throws {
        respond(with: [
            "taskId": "T-134",
            "totalCost": 0,
            "sessions": [],
            "tokenBreakdown": ["input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0],
        ])

        let cost = try await makeClient().getTaskCost(taskId: "T-134")

        XCTAssertEqual(cost.totalCost, 0)
        XCTAssertTrue(cost.sessions.isEmpty)
    }

    // MARK: - Assertion

    private func assertThrows(
        _ work: () async throws -> Void,
        file: StaticString = #filePath,
        line: UInt = #line
    ) async {
        do {
            try await work()
            XCTFail("Expected an error", file: file, line: line)
        } catch {
            // Expected
        }
    }
}
