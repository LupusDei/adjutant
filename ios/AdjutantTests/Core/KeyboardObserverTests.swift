import XCTest
@testable import AdjutantUI

@MainActor
final class KeyboardObserverTests: XCTestCase {
    private let keyboard = KeyboardObserver()
    private let screen = UIScreen.main.bounds

    func testKnowsWhetherTheKeyboardIsOnScreen() {
        XCTAssertFalse(keyboard.isVisible)

        show(height: 336)
        XCTAssertTrue(keyboard.isVisible)

        NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: UIScreen.main)
        XCTAssertFalse(keyboard.isVisible)
    }

    /// Whoever types on a real keyboard only gets a small bar at the bottom, or nothing at all.
    func testARealKeyboardTakesNoRoom() {
        show(height: 69)
        XCTAssertFalse(keyboard.isVisible)

        show(height: 0)
        XCTAssertFalse(keyboard.isVisible)
    }

    private func show(height: CGFloat) {
        let frame = CGRect(x: 0, y: screen.maxY - height, width: screen.width, height: 336)
        NotificationCenter.default.post(
            name: UIResponder.keyboardWillShowNotification,
            object: UIScreen.main,
            userInfo: [UIResponder.keyboardFrameEndUserInfoKey: frame]
        )
    }
}
