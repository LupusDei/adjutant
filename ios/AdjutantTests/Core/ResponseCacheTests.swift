import XCTest
import AdjutantKit
@testable import AdjutantUI

/// The chat messages shown while the current ones load.
@MainActor
final class ResponseCacheTests: XCTestCase {

    override func setUp() async throws {
        ResponseCache().clear()
    }

    override func tearDown() async throws {
        ResponseCache().clear()
    }

    private func message(_ id: String) -> PersistentMessage {
        PersistentMessage(
            id: id,
            agentId: "raynor",
            role: .agent,
            body: "Done.",
            createdAt: "2026-12-15T10:00:00Z",
            updatedAt: "2026-12-15T10:00:00Z"
        )
    }

    func testMessagesAreKeptPerAgent() {
        let sut = ResponseCache()

        sut.updateChatMessages([message("m1")], forAgent: "raynor")

        XCTAssertEqual(sut.chatMessages(forAgent: "raynor").map(\.id), ["m1"])
        XCTAssertTrue(sut.chatMessages(forAgent: "nova").isEmpty)
    }

    func testMessagesSurviveARelaunch() async {
        ResponseCache().updateChatMessages([message("m1")], forAgent: "raynor")

        let afterRelaunch = ResponseCache()
        await afterRelaunch.loadPersistedChatMessages()

        XCTAssertEqual(afterRelaunch.chatMessages(forAgent: "raynor").map(\.id), ["m1"])
    }

    func testClearingForgetsEverything() async {
        let sut = ResponseCache()
        sut.updateChatMessages([message("m1")], forAgent: "raynor")

        sut.clear()

        XCTAssertTrue(sut.chatMessages(forAgent: "raynor").isEmpty)
        let afterRelaunch = ResponseCache()
        await afterRelaunch.loadPersistedChatMessages()
        XCTAssertTrue(afterRelaunch.chatMessages(forAgent: "raynor").isEmpty)
    }
}
