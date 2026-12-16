import AdjutantKit
import SwiftUI

/// One channel: everyone's messages, each with its sender.
struct ChannelView: View {
    @Environment(\.crtTheme) private var theme
    @ObservedObject var viewModel: ChannelViewModel
    let channel: Channel
    let modeController: ChatModeController

    @State private var showMembersSheet = false

    var body: some View {
        VStack(spacing: 0) {
            header
            messages

            if let error = viewModel.errorMessage {
                ErrorBanner(
                    message: error,
                    onRetry: viewModel.hasLoadedMessages ? nil : { Task { await viewModel.loadMessages() } },
                    onDismiss: { viewModel.clearError() }
                )
                .padding(.horizontal)
                .padding(.bottom, CRTTheme.Spacing.xs)
            }

            if viewModel.canJoin {
                joinButton
            } else {
                composer
            }
        }
        .background(theme.background.screen)
        .task {
            await viewModel.loadMessages()
            await viewModel.loadMembers()
        }
        .onAppear { viewModel.channelAppeared() }
        .onDisappear { viewModel.channelDisappeared() }
        .sheet(isPresented: $showMembersSheet) {
            ChannelMembersSheet(viewModel: viewModel, channel: channel)
        }
    }

    // MARK: - Header

    private var header: some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            Button {
                viewModel.clearSelection()
            } label: {
                Image(systemName: "chevron.left")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(theme.primary)
                    .frame(width: 20, height: 44, alignment: .leading)
                    // Wider than it looks, for the thumb
                    .contentShape(Rectangle().inset(by: -14))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to channels")

            VStack(alignment: .leading, spacing: 2) {
                CRTText("#\(channel.displayTitle)", style: .subheader, glowIntensity: .medium)
                CRTText(
                    "\(channel.memberCount) MEMBER\(channel.memberCount == 1 ? "" : "S")",
                    style: .caption,
                    glowIntensity: .subtle,
                    color: theme.dim
                )
            }
            .lineLimit(1)
            Spacer()

            Button {
                showMembersSheet = true
            } label: {
                Image(systemName: "person.2.fill")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(theme.primary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Channel members")

            ChatModeToggle(controller: modeController)
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
        .background(
            theme.background.panel.overlay(
                Rectangle().frame(height: 1).foregroundColor(theme.dim.opacity(0.3)),
                alignment: .bottom
            )
        )
    }

    // MARK: - Messages

    private var messages: some View {
        MessageList(
            messages: viewModel.messages,
            hasLoaded: viewModel.hasLoadedMessages,
            isLoading: viewModel.isLoading,
            hasOlder: viewModel.hasMoreHistory,
            isLoadingOlder: viewModel.isLoadingHistory,
            loadOlder: { await viewModel.loadMoreHistory() },
            refresh: { await viewModel.loadMessages() },
            bubble: { message, group in
                ChatBubble(
                    message: message,
                    isOutgoing: message.isFromUser,
                    isFirstInGroup: group.isFirstInGroup,
                    isLastInGroup: group.isLastInGroup,
                    showOutgoingSenderLabel: true
                )
            },
            emptyChat: { emptyChannel }
        )
    }

    private var emptyChannel: some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            Image(systemName: "bubble.left.and.bubble.right")
                .font(.system(size: 48))
                .foregroundColor(theme.dim)
            CRTText("NO MESSAGES", style: .subheader, glowIntensity: .subtle, color: theme.dim)
            CRTText("Be the first to post in #\(channel.displayTitle).",
                    style: .body, glowIntensity: .none, color: theme.dim.opacity(0.6))
                .multilineTextAlignment(.center)
        }
        .padding(CRTTheme.Spacing.xl)
    }

    // MARK: - Writing

    private var composer: some View {
        ChatInputView(
            text: $viewModel.inputText,
            recipientName: channel.displayTitle.uppercased(),
            canSend: viewModel.canSend,
            onSend: {
                Task { await viewModel.sendMessage() }
            }
        )
    }

    /// Only members can write. An agent that makes a channel is its only member at first.
    private var joinButton: some View {
        Button {
            Task { await viewModel.joinChannel(channel.id) }
        } label: {
            CRTText("JOIN TO WRITE HERE", style: .body, glowIntensity: .medium)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(theme.background.panel)
    }
}
