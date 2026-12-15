import XCTest
@testable import AdjutantKit

/// The wording matches the web app's `task-format.ts`.
final class TaskFormattingTests: XCTestCase {

    private let now = ISO8601DateFormatter().date(from: "2026-12-15T12:00:00Z")!

    private func age(_ iso: String) -> String {
        TaskFormat.age(of: ISO8601DateFormatter().date(from: iso)!, now: now)
    }

    func testAgeInWords() {
        XCTAssertEqual(age("2026-12-15T11:59:40Z"), "just now")
        XCTAssertEqual(age("2026-12-15T11:55:00Z"), "5 min ago")
        XCTAssertEqual(age("2026-12-15T09:00:00Z"), "3 h ago")
        XCTAssertEqual(age("2026-12-14T09:00:00Z"), "yesterday")
        XCTAssertEqual(age("2026-12-11T12:00:00Z"), "4 days ago")
    }

    func testAgeTurnsIntoADateAfterAWeek() {
        XCTAssertEqual(age("2026-11-02T12:00:00Z"), "Nov 2")
        XCTAssertEqual(age("2025-11-02T12:00:00Z"), "Nov 2, 2025")
    }

    func testAgeIsJustNowWhenThisClockIsSlightlyBehind() {
        XCTAssertEqual(age("2026-12-15T12:00:05Z"), "just now")
    }

    func testThePersonUsingTheAppIsYou() {
        XCTAssertEqual(TaskFormat.person("user"), "you")
        XCTAssertEqual(TaskFormat.person("raynor"), "raynor")
    }

    func testDeleteQuestionCountsSubtasks() {
        func question(subtasks: Int) -> String {
            TaskFormat.deleteQuestion(for: TaskItem(id: "T-7", projectId: "p", title: "x", createdAt: "", subtaskCount: subtasks))
        }

        XCTAssertEqual(question(subtasks: 0), "Delete T-7?")
        XCTAssertEqual(question(subtasks: 1), "Delete T-7 and its subtask?")
        XCTAssertEqual(question(subtasks: 3), "Delete T-7 and its 3 subtasks?")
    }

    /// The server's own words are the useful part; "Server error:" in front of them is not.
    func testReasonForAServerErrorIsTheServersMessage() {
        let error = APIClientError.serverError(ApiError(code: "VALIDATION_ERROR", message: "title is too long"))

        XCTAssertEqual(TaskFormat.reason(for: error), "title is too long")
        XCTAssertEqual(TaskFormat.reason(for: APIClientError.timeout), "Request timed out")
    }

    // MARK: - Where a task came from

    func testHistorySaysWhoAddedItAndWhen() {
        let now = ISO8601DateFormatter().date(from: "2026-12-16T00:06:58Z")!
        XCTAssertEqual(TaskFormat.history(of: .fixture("T-1"), cost: nil, now: now), "Added by you 2 h ago.")
    }

    func testHistoryNamesTheProjectWhenItIsKnown() {
        let now = ISO8601DateFormatter().date(from: "2026-12-16T00:06:58Z")!
        XCTAssertEqual(
            TaskFormat.history(of: .fixture("T-1"), project: "adjutant", cost: nil, now: now),
            "Added to adjutant by you 2 h ago."
        )
    }

    func testHistoryMentionsCompletionAndCostWhenThereAreAny() {
        let now = ISO8601DateFormatter().date(from: "2026-12-16T00:06:58Z")!
        let done = TaskItem.fixture("T-1", status: .done, completedAt: "2026-12-15T23:36:00.000Z")

        XCTAssertEqual(
            TaskFormat.history(of: done, cost: 1.234, now: now),
            "Added by you 2 h ago. Finished 30 min ago. Cost so far $1.23."
        )
        XCTAssertEqual(
            TaskFormat.history(of: done, cost: 0, now: now),
            "Added by you 2 h ago. Finished 30 min ago."
        )
    }
}

/// Titles are one line, but they can be long, so their field wraps.
final class OneLineEditTests: XCTestCase {

    func testTypingChangesTheText() {
        let edit = OneLineEdit(from: "Write the note", to: "Write the notes")

        XCTAssertEqual(edit.text, "Write the notes")
        XCTAssertFalse(edit.pressedReturn)
    }

    func testReturnLeavesTheTextAlone() {
        let edit = OneLineEdit(from: "Write the notes", to: "Write the notes\n")

        XCTAssertEqual(edit.text, "Write the notes")
        XCTAssertTrue(edit.pressedReturn)
    }

    func testReturnInTheMiddleCountsToo() {
        let edit = OneLineEdit(from: "Write the notes", to: "Write\n the notes")

        XCTAssertEqual(edit.text, "Write the notes")
        XCTAssertTrue(edit.pressedReturn)
    }

    func testPastedLinesBecomeOne() {
        let edit = OneLineEdit(from: "", to: "Write the notes\nand send them\n")

        XCTAssertEqual(edit.text, "Write the notes and send them")
        XCTAssertFalse(edit.pressedReturn)
    }
}
