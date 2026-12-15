import XCTest
@testable import AdjutantKit

/// What the widget and the Live Activity show.
@MainActor
final class StatusGlanceTests: XCTestCase {

    private let server = FakeTaskServer()
    private let now = ISO8601DateFormatter().date(from: "2026-12-15T22:00:00Z")!

    override func setUp() async throws {
        server.start()
    }

    override func tearDown() async throws {
        server.stop()
    }

    func testShowsAgentsThatNeedYouFirst() async throws {
        server.agents = [("idler", "idle"), ("ghost", "offline"), ("raynor", "working"), ("nova", "stuck")]

        let glance = try await server.client.getStatusGlance(now: now)

        XCTAssertEqual(glance.agents, [
            AgentSummary(name: "nova", status: "blocked"),
            AgentSummary(name: "raynor", status: "working"),
            AgentSummary(name: "idler", status: "idle"),
        ])
    }

    /// The same tasks as the Tasks tab shows, so that the numbers agree.
    func testCountsTopLevelTasksOnly() async throws {
        server.tasks = [.fixture("T-1", title: "Ship it", status: .inProgress, assignee: "raynor"), .fixture("T-2")]

        let glance = try await server.client.getStatusGlance(now: now)

        XCTAssertEqual(glance.tasksInProgress, [TaskSummary(id: "T-1", title: "Ship it", assignee: "raynor")])
        XCTAssertEqual(server.listQueries.map { $0["parentId"] }, ["none", "none"])
    }

    func testRecentlyCompletedMeansWithinTheLastHour() async throws {
        server.tasks = [
            .fixture("T-1", status: .done, completedAt: "2026-12-15T21:30:00.000Z"),
            .fixture("T-2", status: .done, completedAt: "2026-12-15T20:59:00.000Z"),
        ]

        let glance = try await server.client.getStatusGlance(now: now)

        XCTAssertEqual(glance.recentlyCompleted.map(\.id), ["T-1"])
    }

    func testAnUnreachableServerIsAnError() async {
        server.failure = "Offline"

        do {
            _ = try await server.client.getStatusGlance(now: now)
            XCTFail("Expected an error")
        } catch {}
    }

    /// One line is all there is room for, and a Live Activity's state must stay under 4 KB.
    func testLongTitlesAreCut() {
        let summary = TaskSummary(.fixture("T-1", title: String(repeating: "x", count: 300)))

        XCTAssertEqual(summary.title.count, 80)
    }
}
