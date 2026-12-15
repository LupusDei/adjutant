import XCTest
@testable import AdjutantKit

/// Who has how much to do.
final class TaskWorkloadTests: XCTestCase {

    func testCountsEachPersonsOpenTasks() {
        let workload = TaskWorkload(openTasks: [
            .fixture("T-1", assignee: "raynor"), .fixture("T-2", assignee: "nova"),
            .fixture("T-3", assignee: "raynor"), .fixture("T-4"),
        ])

        XCTAssertEqual(workload.openCount(for: "raynor"), 2)
        XCTAssertEqual(workload.openCount(for: "nova"), 1)
        XCTAssertEqual(workload.openCount(for: "ghost"), 0)
    }

    func testTheCurrentTaskIsTheFirstInProgress() {
        let workload = TaskWorkload(openTasks: [
            .fixture("T-5", status: .inProgress, assignee: "raynor"),
            .fixture("T-6", status: .inProgress, assignee: "raynor"),
            .fixture("T-7", status: .todo, assignee: "nova"),
        ])

        XCTAssertEqual(workload.currentTask(of: "raynor")?.id, "T-5")
        XCTAssertNil(workload.currentTask(of: "nova"), "Nova has not started yet")
    }

    /// Like the Tasks tab, which counts a task and its subtasks as one.
    func testCountsWorkInProgressWithoutSubtasks() {
        let workload = TaskWorkload(openTasks: [
            .fixture("T-1", status: .inProgress),
            .fixture("T-2", parentId: "T-1", status: .inProgress),
            .fixture("T-3", status: .todo),
        ])

        XCTAssertEqual(workload.inProgressCount, 1)
    }

    func testStartsOutEmpty() {
        XCTAssertEqual(TaskWorkload().inProgressCount, 0)
        XCTAssertNil(TaskWorkload().currentTask(of: "raynor"))
    }
}
