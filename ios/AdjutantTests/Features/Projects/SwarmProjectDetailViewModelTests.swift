import XCTest
@testable import AdjutantKit
@testable import AdjutantUI

/// The page of a project.
@MainActor
final class SwarmProjectDetailViewModelTests: XCTestCase {
    override func tearDown() async throws {
        MockURLProtocol.mockHandler = nil
        try await super.tearDown()
    }

    /// The server only knows how far auto-develop is while it's on, and refuses to answer otherwise.
    func testAProjectWithoutAutoDevelopShowsNoError() async throws {
        let page = makePage(autoDevelop: false)

        await page.refresh()

        XCTAssertNil(page.errorMessage)
        XCTAssertFalse(page.autoDevelopEnabled)
        XCTAssertNil(page.autoDevelopStatus)
    }

    func testAProjectWithAutoDevelopShowsHowFarItIs() async throws {
        let page = makePage(autoDevelop: true)

        await page.refresh()

        XCTAssertNil(page.errorMessage)
        XCTAssertTrue(page.autoDevelopEnabled)
        XCTAssertEqual(page.autoDevelopStatus?.currentPhase, "ideate")
    }

    private func makePage(autoDevelop: Bool) -> SwarmProjectDetailViewModel {
        let project: [String: Any] = [
            "id": "0e578d15", "name": "corner-shop", "path": "/tmp/corner-shop", "mode": "swarm",
            "sessions": [String](), "createdAt": "2026-02-16T20:39:13.691Z", "autoDevelop": autoDevelop
        ]
        let progress: [String: Any] = [
            "enabled": true, "paused": false, "pausedAt": NSNull(), "currentPhase": "ideate",
            "activeCycleId": "58139428-b088-4769-ac41-53bd4dcf77d4", "visionContext": "Sell more",
            "proposals": ["inReview": 0, "accepted": 0, "escalated": 0, "dismissed": 0],
            "cycleStats": ["totalCycles": 1, "completedCycles": 0, "currentCycleNumber": 1],
            "productOwner": "adjutant-coordinator"
        ]
        MockURLProtocol.mockHandler = { request in
            let answer: Any
            switch request.url!.lastPathComponent {
            case "0e578d15":
                answer = project
            case "auto-develop" where autoDevelop:
                answer = progress
            case "auto-develop":
                return try MockURLProtocol.mockError(
                    statusCode: 400, code: "BAD_REQUEST", message: "Auto-develop is not enabled for this project"
                )(request)
            default:
                answer = [String]()
            }
            return try MockURLProtocol.mockResponse(json: [
                "success": true, "data": answer, "timestamp": "2026-12-16T03:29:07.304Z"
            ])(request)
        }
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        return SwarmProjectDetailViewModel(
            project: Project(
                id: "0e578d15", name: "corner-shop", path: "/tmp/corner-shop", mode: "swarm",
                createdAt: "2026-02-16T20:39:13.691Z"
            ),
            apiClient: APIClient(
                configuration: APIClientConfiguration(
                    baseURL: URL(string: "http://test.local/api")!, retryPolicy: .none
                ),
                urlSessionConfiguration: session
            )
        )
    }
}
