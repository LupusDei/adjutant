import Foundation

/// What the chat tab shows. It stays while other tabs are open, so that a half-written message is
/// still there when you come back, and one that you have just sent is still delivered.
@MainActor
final class ChatSession {
    let modeController = ChatModeController()
    private(set) lazy var directChats = ChatViewModel()
    private(set) lazy var channels = ChannelViewModel()

    /// Shows the chat with an agent, also when a channel is open.
    func openChat(with agentId: String) {
        modeController.switchTo(.directMessages)
        directChats.setRecipient(agentId)
    }
}
