import Combine
import SwiftUI

/// Knows whether the on-screen keyboard is there and takes up room.
@MainActor
final class KeyboardObserver: ObservableObject {
    @Published private(set) var isVisible = false

    init() {
        let center = NotificationCenter.default
        center.publisher(for: UIResponder.keyboardWillShowNotification)
            .map { notification in
                guard let frame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else {
                    return false
                }
                // With a real keyboard, iOS also says that one comes up, but at most it is a
                // small bar at the bottom.
                let screen = (notification.object as? UIScreen) ?? UIScreen.main
                return screen.bounds.maxY - frame.minY > 100
            }
            .merge(with: center.publisher(for: UIResponder.keyboardWillHideNotification).map { _ in false })
            .removeDuplicates()
            .assign(to: &$isVisible)
    }
}

/// Closes the keyboard, whichever text field it belongs to.
@MainActor
func hideKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}
