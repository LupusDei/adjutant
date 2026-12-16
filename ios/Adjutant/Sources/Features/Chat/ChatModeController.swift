import Foundation
import Combine

/// Which surface the chat tab is showing.
enum ChatMode: String, CaseIterable, Sendable {
    case directMessages
    case channels
}

/// Drives the chat tab's DM ↔ Channels switch (adj-164.6.5). Which chat and which channel is
/// open is up to their view models, so flipping back and forth never loses the user's place.
@MainActor
final class ChatModeController: ObservableObject {
    /// The active surface. Defaults to direct messages (the pre-channels behavior).
    @Published private(set) var mode: ChatMode = .directMessages

    /// Switch to a specific surface. Idempotent when already in that mode.
    func switchTo(_ newMode: ChatMode) {
        guard newMode != mode else { return }
        mode = newMode
    }

    /// Flip to the other surface.
    func toggle() {
        switchTo(mode == .directMessages ? .channels : .directMessages)
    }
}
