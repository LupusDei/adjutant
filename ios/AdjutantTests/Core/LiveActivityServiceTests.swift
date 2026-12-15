#if os(iOS)
import XCTest
import AdjutantKit
@testable import AdjutantUI

/// The Live Activity's state, and what the service does when there is nothing to act on.
/// Starting a real activity needs the app on screen, so that is checked by hand.
@MainActor
final class LiveActivityServiceTests: XCTestCase {

    private typealias ContentState = AdjutantActivityAttributes.ContentState

    private let service = LiveActivityService.shared

    private func glance(agents: Int = 0, inProgress: Int = 0, completed: Int = 0, title: String = "Task") -> StatusGlance {
        func tasks(_ count: Int, from first: Int) -> [TaskSummary] {
            (0..<count).map { TaskSummary(id: "T-\(first + $0)", title: title, assignee: "raynor") }
        }
        return StatusGlance(
            agents: (0..<agents).map { AgentSummary(name: "agent-\($0)", status: "working") },
            tasksInProgress: tasks(inProgress, from: 1),
            recentlyCompleted: tasks(completed, from: 100)
        )
    }

    // MARK: - State

    func testStateCountsEverythingAndListsTheFirstFew() {
        let state = ContentState(glance(agents: 5, inProgress: 4, completed: 6), unreadMessageCount: 2)

        XCTAssertEqual(state.agentCount, 5)
        XCTAssertEqual(state.activeAgents.map(\.name), ["agent-0", "agent-1", "agent-2"])
        XCTAssertEqual(state.tasksInProgressCount, 4)
        XCTAssertEqual(state.tasksInProgress.map(\.id), ["T-1", "T-2"])
        XCTAssertEqual(state.recentlyCompleted.map(\.id), ["T-100", "T-101", "T-102"])
        XCTAssertEqual(state.unreadMessageCount, 2)
    }

    func testStateOfAQuietMoment() {
        let state = ContentState(glance())

        XCTAssertEqual(state.agentCount, 0)
        XCTAssertEqual(state.tasksInProgressCount, 0)
        XCTAssertTrue(state.activeAgents.isEmpty)
        XCTAssertTrue(state.tasksInProgress.isEmpty)
        XCTAssertTrue(state.recentlyCompleted.isEmpty)
    }

    /// iOS refuses an update whose encoded state is larger than 4 KB.
    func testStateStaysUnderTheLimitWithALotGoingOn() throws {
        let longestTitle = String(repeating: "界", count: 80)
        let state = ContentState(glance(agents: 40, inProgress: 60, completed: 20, title: longestTitle))

        XCTAssertLessThan(try JSONEncoder().encode(state).count, 4_096)
    }

    // MARK: - Nothing to act on

    func testEndingWithoutAnActivityLeavesNothingRunning() async {
        await service.endAllActivities()

        XCTAssertFalse(service.hasActiveActivity)
        XCTAssertNil(service.currentActivityId)
    }

    func testUpdatingWithoutAnActivityDoesNotStartOne() async {
        await service.endAllActivities()

        await service.updateActivity(with: ContentState(glance(agents: 1)))

        XCTAssertFalse(service.hasActiveActivity)
    }

    // MARK: - Errors

    func testErrorsSayWhatHappened() {
        let cause = NSError(domain: "test", code: 1, userInfo: [NSLocalizedDescriptionKey: "Too many activities."])

        XCTAssertEqual(LiveActivityError.notSupported.errorDescription, "Live Activities are not supported on this device")
        XCTAssertEqual(LiveActivityError.alreadyActive.errorDescription, "A Live Activity is already running")
        XCTAssertEqual(LiveActivityError.noActiveActivity.errorDescription, "No active Live Activity to update")
        XCTAssertEqual(LiveActivityError.startFailed(cause).errorDescription, "Failed to start Live Activity: Too many activities.")
        XCTAssertEqual(LiveActivityError.updateFailed(cause).errorDescription, "Failed to update Live Activity: Too many activities.")
    }
}
#endif
