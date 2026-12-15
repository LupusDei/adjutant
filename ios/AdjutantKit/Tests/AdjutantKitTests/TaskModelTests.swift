import XCTest
@testable import AdjutantKit

/// Decoding and encoding of the task models. The JSON is copied from real responses.
final class TaskModelTests: XCTestCase {

    private static let detailJSON = """
    {
      "id": "T-134",
      "projectId": "0e578d15",
      "parentId": null,
      "title": "Replace Beads and Epics with Tasks in the iOS app",
      "description": "One tab, one list.\\n\\nThe overview and Live Activity should count tasks too.",
      "status": "in_progress",
      "priority": "high",
      "assignee": "raynor",
      "createdBy": "user",
      "createdAt": "2026-12-15T21:06:58.719Z",
      "updatedAt": "2026-12-15T21:06:58.724Z",
      "completedAt": null,
      "subtaskCount": 2,
      "subtaskDoneCount": 1,
      "subtasks": [
        {
          "id": "T-137",
          "projectId": "0e578d15",
          "parentId": "T-134",
          "title": "Count tasks in the Live Activity and widgets",
          "description": "",
          "status": "todo",
          "priority": "normal",
          "assignee": null,
          "createdBy": "user",
          "createdAt": "2026-12-15T21:06:58.726Z",
          "updatedAt": "2026-12-15T21:06:58.726Z",
          "completedAt": null,
          "subtaskCount": 0,
          "subtaskDoneCount": 0
        },
        {
          "id": "T-135",
          "projectId": "0e578d15",
          "parentId": "T-134",
          "title": "Task list with swipe to complete",
          "description": "",
          "status": "done",
          "priority": "normal",
          "assignee": "raynor",
          "createdBy": "user",
          "createdAt": "2026-12-15T21:06:58.721Z",
          "updatedAt": "2026-12-15T21:06:58.722Z",
          "completedAt": "2026-12-15T21:06:58.722Z",
          "subtaskCount": 0,
          "subtaskDoneCount": 0
        }
      ],
      "parent": null
    }
    """

    private static let subtaskDetailJSON = """
    {
      "id": "T-151",
      "projectId": "0e578d15",
      "parentId": "T-150",
      "title": "Fixture child",
      "description": "",
      "status": "todo",
      "priority": "low",
      "assignee": null,
      "createdBy": "raynor",
      "createdAt": "2026-12-15T21:09:11.263Z",
      "updatedAt": "2026-12-15T21:09:11.263Z",
      "completedAt": null,
      "subtaskCount": 0,
      "subtaskDoneCount": 0,
      "subtasks": [],
      "parent": { "id": "T-150", "title": "Fixture parent", "status": "todo" }
    }
    """

    private func decodeDetail(_ json: String) throws -> TaskDetail {
        try JSONDecoder().decode(TaskDetail.self, from: Data(json.utf8))
    }

    private func encodeToDictionary(_ value: some Encodable) throws -> [String: Any] {
        let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(value))
        return try XCTUnwrap(object as? [String: Any])
    }

    // MARK: - Task

    func testDetailDecodesTheTaskItself() throws {
        let task = try decodeDetail(Self.detailJSON).task

        XCTAssertEqual(task.id, "T-134")
        XCTAssertEqual(task.projectId, "0e578d15")
        XCTAssertNil(task.parentId)
        XCTAssertEqual(task.title, "Replace Beads and Epics with Tasks in the iOS app")
        XCTAssertTrue(task.description.contains("\n\n"), "line breaks in the description survive")
        XCTAssertEqual(task.status, .inProgress)
        XCTAssertEqual(task.priority, .high)
        XCTAssertEqual(task.assignee, "raynor")
        XCTAssertEqual(task.createdBy, "user")
        XCTAssertNil(task.completedAt)
        XCTAssertEqual(task.subtaskCount, 2)
        XCTAssertEqual(task.subtaskDoneCount, 1)
    }

    func testDetailDecodesSubtasksInServerOrder() throws {
        let detail = try decodeDetail(Self.detailJSON)

        XCTAssertEqual(detail.subtasks.map(\.id), ["T-137", "T-135"])
        XCTAssertEqual(detail.subtasks.map(\.status), [.todo, .done])
        XCTAssertNil(detail.parent)
    }

    func testDetailOfASubtaskNamesItsParent() throws {
        let detail = try decodeDetail(Self.subtaskDetailJSON)

        XCTAssertEqual(detail.task.parentId, "T-150")
        XCTAssertEqual(detail.parent, TaskParent(id: "T-150", title: "Fixture parent", status: .todo))
        XCTAssertTrue(detail.subtasks.isEmpty)
    }

    func testDatesParseWithFractionalSeconds() throws {
        let finished = try decodeDetail(Self.detailJSON).subtasks[1]

        XCTAssertEqual(try XCTUnwrap(finished.createdDate).timeIntervalSince1970, 1_797_368_818.721, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(finished.completedDate).timeIntervalSince1970, 1_797_368_818.722, accuracy: 0.001)
    }

    func testCompletedDateIsNilWhileOpen() throws {
        XCTAssertNil(try decodeDetail(Self.detailJSON).task.completedDate)
    }

    // MARK: - NewTask

    func testNewTaskLeavesOutWhatWasNotChosen() throws {
        let body = try encodeToDictionary(NewTask(projectId: "0e578d15", title: "Just a title"))

        XCTAssertEqual(body as NSDictionary, ["projectId": "0e578d15", "title": "Just a title"])
    }

    func testNewTaskEncodesEveryChoice() throws {
        let body = try encodeToDictionary(NewTask(
            projectId: "0e578d15",
            title: "A subtask",
            description: "Details",
            priority: .low,
            assignee: "raynor",
            parentId: "T-134"
        ))

        XCTAssertEqual(body as NSDictionary, [
            "projectId": "0e578d15",
            "title": "A subtask",
            "description": "Details",
            "priority": "low",
            "assignee": "raynor",
            "parentId": "T-134",
        ])
    }

    // MARK: - TaskChanges

    func testChangesLeaveOutUntouchedFields() throws {
        let body = try encodeToDictionary(TaskChanges(status: .inProgress))

        XCTAssertEqual(body as NSDictionary, ["status": "in_progress"])
    }

    func testChangesEncodeTitleDescriptionAndPriority() throws {
        let body = try encodeToDictionary(TaskChanges(title: "New title", description: "", priority: .normal))

        XCTAssertEqual(body as NSDictionary, ["title": "New title", "description": "", "priority": "normal"])
    }

    func testAssigningEncodesTheName() throws {
        let body = try encodeToDictionary(TaskChanges(assignment: .to("raynor")))

        XCTAssertEqual(body as NSDictionary, ["assignee": "raynor"])
    }

    /// Leaving `assignee` out means "don't touch it", so taking a task off someone needs an explicit null.
    func testUnassigningEncodesNull() throws {
        let body = try encodeToDictionary(TaskChanges(assignment: .nobody))

        XCTAssertEqual(body as NSDictionary, ["assignee": NSNull()])
    }
}
