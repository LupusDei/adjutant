import XCTest
@testable import AdjutantKit

/// `GET /api/overview` and `GET /api/events/timeline`. The JSON is copied from real responses.
final class OverviewAndTimelineTests: XCTestCase {

    override func tearDown() {
        MockURLProtocol.mockHandler = nil
    }

    private func makeClient() -> APIClient {
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        return APIClient(
            configuration: APIClientConfiguration(
                baseURL: URL(string: "http://test.local/api")!,
                retryPolicy: .none
            ),
            urlSessionConfiguration: session
        )
    }

    // MARK: - Overview

    func testOverviewDecodesAgentsProjectsAndUnreadMessages() async throws {
        MockURLProtocol.mockHandler = MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": [
                "projects": [["id": "0e578d15", "name": "adjutant", "path": "/code/adjutant"]],
                "agents": [[
                    "id": "raynor",
                    "name": "raynor",
                    "status": "working",
                    "project": "adjutant",
                    "currentTask": "Moving the iOS app to tasks",
                    "unreadCount": 7,
                    "sessionId": "32ef5938-523b-49f4-80b6-d2b4bc23236b",
                    "cost": NSNull(),
                    "contextPercent": NSNull(),
                ]],
                "unreadMessages": [[
                    "agentId": "raynor",
                    "unreadCount": 7,
                    "latestBody": "Ready for review",
                    "latestCreatedAt": "2026-12-15 21:07:00",
                ]],
            ],
            "timestamp": "2026-12-15T21:09:03.441Z",
        ])

        let overview = try await makeClient().getGlobalOverview()

        XCTAssertEqual(overview.projects.map(\.id), ["0e578d15"])
        XCTAssertEqual(overview.agents.first?.currentTask, "Moving the iOS app to tasks")
        XCTAssertNil(overview.agents.first?.cost)
        XCTAssertEqual(overview.unreadMessages.map(\.agentId), ["raynor"])
    }

    // MARK: - Timeline

    private static let timelineJSON: [String: Any] = [
        "events": [[
            "id": "ef9add07-ee5a-43eb-b5fd-f5e677794f92",
            "eventType": "task_updated",
            "agentId": "user",
            "action": "Updated T-147: to do → in progress",
            "detail": [
                "projectId": "3ba5667d",
                "title": "Publish The Reach as a standalone page",
                "status": "in_progress",
                "previousStatus": "todo",
                "assignee": "raynor",
            ],
            "taskId": "T-147",
            "messageId": NSNull(),
            "createdAt": "2026-12-15T21:06:58Z",
        ]],
        "hasMore": true,
    ]

    func testTimelineEventsCarryTheirTask() async throws {
        MockURLProtocol.mockHandler = MockURLProtocol.mockResponse(json: Self.timelineJSON)

        let timeline = try await makeClient().getTimelineEvents()

        XCTAssertEqual(timeline.events.first?.eventType, "task_updated")
        XCTAssertEqual(timeline.events.first?.taskId, "T-147")
        XCTAssertTrue(timeline.hasMore)
    }

    func testTimelineCanBeLimitedToOneTask() async throws {
        var url: URL?
        MockURLProtocol.mockHandler = { request in
            url = request.url
            return try MockURLProtocol.mockResponse(json: Self.timelineJSON)(request)
        }

        _ = try await makeClient().getTimelineEvents(taskId: "T-147")

        let query = URLComponents(url: try XCTUnwrap(url), resolvingAgainstBaseURL: false)?.queryItems
        XCTAssertEqual(query?.first { $0.name == "taskId" }?.value, "T-147")
    }

    // MARK: - Links to tasks

    private func openableTaskId(_ eventType: String, taskId: String?) -> String? {
        TimelineEvent(id: "e", eventType: eventType, agentId: "raynor", action: "", taskId: taskId, createdAt: "")
            .openableTaskId
    }

    func testEventsLinkToTheirTask() {
        XCTAssertEqual(openableTaskId("task_updated", taskId: "T-147"), "T-147")
        XCTAssertEqual(openableTaskId("status_change", taskId: "T-147"), "T-147")
        XCTAssertNil(openableTaskId("status_change", taskId: nil))
    }

    func testThereIsNoLinkToATaskThatIsGone() {
        XCTAssertNil(openableTaskId("task_deleted", taskId: "T-147"))
        XCTAssertNil(openableTaskId("task_completed", taskId: "adj-028.1.6"), "An old bead is not a task")
    }
}
