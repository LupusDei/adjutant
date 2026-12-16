import AdjutantKit
import SwiftUI

/// The chat with one agent.
struct ChatView: View {
    @Environment(\.crtTheme) private var theme
    @ObservedObject var viewModel: ChatViewModel
    let modeController: ChatModeController

    @State private var showRecipientSelector = false
    @State private var showConnectionDetails = false
    @State private var showSearch = false
    @State private var selectedSession: ManagedSession?

    var body: some View {
        VStack(spacing: 0) {
            header

            if viewModel.connectionState == .disconnected {
                connectionBanner
            }

            messages

            if let error = viewModel.errorMessage {
                ErrorBanner(message: error, onDismiss: { viewModel.clearError() })
                    .padding(.horizontal)
                    .padding(.bottom, CRTTheme.Spacing.xs)
            }
            if let error = viewModel.speechError {
                ErrorBanner(message: error, onDismiss: { viewModel.clearSpeechError() })
                    .padding(.horizontal)
                    .padding(.bottom, CRTTheme.Spacing.xs)
            }

            if !viewModel.selectedRecipient.isEmpty {
                composer
            }
        }
        .background(theme.background.screen)
        .onAppear {
            viewModel.onAppear()
            NotificationService.shared.isViewingChat = true
            NotificationService.shared.activeViewingAgentId = viewModel.selectedRecipient
        }
        .onDisappear {
            viewModel.onDisappear()
            NotificationService.shared.isViewingChat = false
            NotificationService.shared.activeViewingAgentId = nil
        }
        .onChange(of: viewModel.selectedRecipient) { _, recipient in
            NotificationService.shared.activeViewingAgentId = recipient
        }
        .onChange(of: showRecipientSelector) { _, isShowing in
            if isShowing {
                Task { await viewModel.loadRecipients() }
            }
        }
        .sheet(isPresented: $showRecipientSelector) {
            RecipientSelectorSheet(
                recipients: viewModel.availableRecipients,
                selectedRecipient: viewModel.selectedRecipient,
                unreadCounts: viewModel.unreadCounts,
                onSelect: { recipient in
                    viewModel.setRecipient(recipient)
                    showRecipientSelector = false
                }
            )
        }
        .sheet(isPresented: $showSearch) {
            ChatSearchSheet(viewModel: viewModel)
        }
        .sheet(isPresented: $showConnectionDetails) {
            ConnectionDetailsSheet(
                method: viewModel.communicationMethod,
                state: viewModel.connectionState,
                networkType: NetworkMonitor.shared.connectionType,
                serverURL: viewModel.serverURL,
                lastPollTime: viewModel.lastPollTime,
                pollingInterval: ChatViewModel.pollingInterval
            )
        }
        .fullScreenCover(item: $selectedSession) { session in
            let wsClient = WebSocketClient(
                baseURL: AppState.shared.apiBaseURL,
                apiKey: AppState.shared.apiKey
            )
            SessionChatView(session: session, wsClient: wsClient, showDismiss: true)
        }
        .onReceive(NotificationCenter.default.publisher(for: .switchToSession)) { notification in
            if let sessionId = notification.userInfo?["sessionId"] as? String {
                Task {
                    if let session = try? await AppState.shared.apiClient.getSession(id: sessionId) {
                        selectedSession = session
                    }
                }
            }
        }
    }

    // MARK: - Header

    private var header: some View {
        HStack(spacing: CRTTheme.Spacing.xs) {
            Button {
                showRecipientSelector = true
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: CRTTheme.Spacing.xs) {
                        CRTText(
                            viewModel.selectedRecipient.isEmpty ? "CHOOSE AN AGENT" : viewModel.recipientDisplayName,
                            style: .subheader, glowIntensity: .medium
                        )
                        Image(systemName: "chevron.down")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundColor(theme.primary)
                    }
                    recipientStatus
                }
                .lineLimit(1)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Spacer(minLength: CRTTheme.Spacing.xs)

            Button {
                showSearch = true
            } label: {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundColor(theme.primary)
                    .frame(width: 32, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Search messages")

            ChatModeToggle(controller: modeController)
            SessionSwitcherButton(onSessionSelected: { selectedSession = $0 })
            ConnectionStatusBadge(
                method: viewModel.communicationMethod,
                state: viewModel.connectionState,
                onTap: { showConnectionDetails = true }
            )
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
        .background(
            theme.background.panel
                .overlay(
                    Rectangle()
                        .frame(height: 1)
                        .foregroundColor(theme.dim.opacity(0.3)),
                    alignment: .bottom
                )
        )
        .contentShape(Rectangle())
        .simultaneousGesture(
            DragGesture(minimumDistance: 20, coordinateSpace: .local)
                .onEnded { value in
                    if value.translation.height > 30 { hideKeyboard() }
                }
        )
    }

    /// What the agent is doing. Empty until that is known.
    private var recipientStatus: some View {
        let status = viewModel.recipient?.status ?? .offline
        let isKnown = viewModel.hasLoadedRecipients && !viewModel.selectedRecipient.isEmpty
        let task = viewModel.recipient?.currentTask.map { ": \($0)" } ?? ""
        return CRTText(
            isKnown ? status.label + task : " ",
            style: .caption, glowIntensity: .subtle, color: status.badge.color
        )
    }

    private var connectionBanner: some View {
        HStack(spacing: CRTTheme.Spacing.xs) {
            Image(systemName: "wifi.slash")
                .font(.system(size: 12))
                .foregroundColor(CRTTheme.State.warning)
            CRTText(
                "CAN'T REACH ADJUTANT",
                style: .caption, glowIntensity: .subtle, color: CRTTheme.State.warning
            )
            Spacer()
            Button {
                viewModel.reconnect()
            } label: {
                CRTText("RETRY", style: .caption, glowIntensity: .medium)
                    .frame(minWidth: 44, minHeight: 32, alignment: .trailing)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .background(CRTTheme.State.warning.opacity(0.1))
    }

    // MARK: - Messages

    private var messages: some View {
        MessageList(
            messages: viewModel.messages,
            hasLoaded: viewModel.hasLoaded,
            isLoading: viewModel.isLoading,
            hasOlder: viewModel.hasMoreHistory,
            isLoadingOlder: viewModel.isLoadingHistory,
            loadOlder: { await viewModel.loadMoreHistory() },
            refresh: { await viewModel.refresh() },
            bubble: { message, group in
                ChatBubble(
                    message: message,
                    isOutgoing: message.isFromUser,
                    isFirstInGroup: group.isFirstInGroup,
                    isLastInGroup: group.isLastInGroup,
                    isPlaying: viewModel.isPlaying(message: message),
                    isSynthesizing: viewModel.isSynthesizing(message: message),
                    onPlay: { Task { await viewModel.playAudio(for: message) } },
                    onStop: { viewModel.stopAudio() },
                    onRetry: { Task { await viewModel.retry(message) } },
                    onDiscard: { viewModel.discard(message) }
                )
            },
            emptyChat: { emptyChat }
        )
        // Each chat starts at its newest message.
        .id(viewModel.selectedRecipient)
    }

    private var emptyChat: some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            Image(systemName: "bubble.left.and.bubble.right")
                .font(.system(size: 48))
                .foregroundColor(theme.dim)

            CRTText("NO MESSAGES", style: .subheader, glowIntensity: .subtle, color: theme.dim)
            CRTText(
                "Send a message to start a conversation with \(viewModel.recipientDisplayName).",
                style: .body, glowIntensity: .none, color: theme.dim.opacity(0.6)
            )
            .multilineTextAlignment(.center)
        }
        .padding(CRTTheme.Spacing.xl)
    }

    // MARK: - Writing

    private var composer: some View {
        ChatInputView(
            text: $viewModel.inputText,
            recipientName: viewModel.recipientDisplayName,
            canSend: viewModel.canSend,
            onSend: {
                Task { await viewModel.sendMessage() }
            },
            attachments: viewModel.attachments,
            isRecordingVoice: viewModel.isRecordingVoice,
            onVoiceToggle: { viewModel.toggleVoiceRecording() }
        )
    }
}

// MARK: - Preview

#Preview("Chat") {
    ChatView(
        viewModel: ChatViewModel(
            apiClient: APIClient(configuration: APIClientConfiguration(baseURL: URL(string: "http://localhost:3000")!))
        ),
        modeController: ChatModeController()
    )
}
