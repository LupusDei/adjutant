import XCTest
@testable import AdjutantUI

/// The chat tab shows either the direct messages or the channels.
@MainActor
final class ChatNavigationTests: XCTestCase {
    func testStartsWithDirectMessages() {
        XCTAssertEqual(ChatModeController().mode, .directMessages)
    }

    func testSwitchesBackAndForth() {
        let controller = ChatModeController()

        controller.switchTo(.channels)
        XCTAssertEqual(controller.mode, .channels)
        controller.switchTo(.channels)
        XCTAssertEqual(controller.mode, .channels)

        controller.toggle()
        XCTAssertEqual(controller.mode, .directMessages)
        controller.toggle()
        XCTAssertEqual(controller.mode, .channels)
    }
}
