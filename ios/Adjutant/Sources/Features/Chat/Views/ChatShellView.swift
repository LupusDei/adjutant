import AdjutantKit
import SwiftUI

/// The chat tab: the chats with single agents, or the channels. The switch is in each header.
struct ChatShellView: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator

    private let session: ChatSession
    @ObservedObject private var modeController: ChatModeController
    @ObservedObject private var channels: ChannelViewModel

    init(session: ChatSession) {
        self.session = session
        modeController = session.modeController
        channels = session.channels
    }

    var body: some View {
        Group {
            switch modeController.mode {
            case .directMessages:
                ChatView(viewModel: session.directChats, modeController: modeController)
            case .channels:
                if let channel = channels.selectedChannel {
                    ChannelView(viewModel: channels, channel: channel, modeController: modeController)
                } else {
                    ChannelListView(viewModel: channels, modeController: modeController)
                }
            }
        }
        .background(theme.background.screen)
        .onAppear(perform: openRequestedChat)
        .onChange(of: coordinator.pendingChatAgentId) { openRequestedChat() }
    }

    /// Opens the chat that a notification or another screen has asked for.
    private func openRequestedChat() {
        guard let agent = coordinator.pendingChatAgentId else { return }
        coordinator.pendingChatAgentId = nil
        session.openChat(with: agent)
    }
}
