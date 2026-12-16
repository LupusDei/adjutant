import AdjutantKit
import SwiftUI

/// The Claude Code sessions that report to Adjutant through the plugin's hooks, open ones first.
/// Sessions are started in the Claude apps, not here. Tapping one opens the chat with its agent,
/// and what is written there reaches the session when it next stops.
struct SessionsView: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator
    @StateObject private var viewModel = SessionsViewModel(apiClient: { AppState.shared.apiClient })
    @StateObject private var live = LiveConnection()

    /// How often the list is loaded again while it is shown, for sessions whose process went away
    /// without a word.
    private static let reloadInterval: Duration = .seconds(30)

    var body: some View {
        VStack(spacing: 0) {
            header
            content
        }
        .background(theme.background.screen)
        .onAppear { live.connect(to: AppState.shared.apiClient.configuration) }
        .onDisappear { live.disconnect() }
        .onReceive(live.sessionChange) { viewModel.apply($0) }
        // What happened while the connection was down is lost.
        .onReceive(live.$state.removeDuplicates().filter { $0 == .connected }) { _ in
            Task { await viewModel.load() }
        }
        .task {
            await viewModel.load()
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.reloadInterval)
                if Task.isCancelled { break }
                await viewModel.load()
            }
        }
    }

    // MARK: - Header

    private var header: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                CRTText("SESSIONS", style: .subheader, glowIntensity: .medium)
                CRTText("\(viewModel.open.count) OPEN", style: .caption, glowIntensity: .subtle, color: theme.dim)
            }
            Spacer()
            CRTText(syncLabel, style: .caption, glowIntensity: .subtle, color: theme.dim)
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
        .background(theme.background.panel)
    }

    private var syncLabel: String {
        if viewModel.isLoading { return "SYNCING..." }
        return live.state == .connected ? "LIVE" : "OFFLINE"
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        if viewModel.isLoading && viewModel.sessions.isEmpty {
            VStack(spacing: CRTTheme.Spacing.md) {
                LoadingIndicator(size: .large)
                CRTText("LOADING SESSIONS...", style: .caption, glowIntensity: .subtle, color: theme.dim)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                    if let error = viewModel.loadError {
                        ErrorBanner(
                            message: error,
                            onRetry: { Task { await viewModel.load() } }
                        )
                    }

                    if viewModel.sessions.isEmpty && viewModel.loadError == nil {
                        emptyView
                    }

                    ForEach(viewModel.open) { session in
                        SessionRow(session: session) { openChat(with: session) }
                    }

                    if !viewModel.ended.isEmpty {
                        CRTText("ENDED TODAY", style: .caption, glowIntensity: .subtle, color: theme.dim)
                            .padding(.top, CRTTheme.Spacing.sm)
                        ForEach(viewModel.ended) { session in
                            SessionRow(session: session) { openChat(with: session) }
                        }
                    }
                }
                .padding(CRTTheme.Spacing.md)
            }
            .pullToRefresh { await viewModel.load() }
        }
    }

    private var emptyView: some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            Image(systemName: "terminal")
                .font(.system(size: 48))
                .foregroundColor(theme.dim)
            CRTText("NO SESSIONS YET", style: .subheader, glowIntensity: .subtle, color: theme.dim)
            CRTText(
                "Start Claude Code with the Adjutant plugin in one of your projects, and it shows up here.",
                style: .body, glowIntensity: .none, color: theme.dim.opacity(0.6)
            )
            .multilineTextAlignment(.center)
        }
        .padding(CRTTheme.Spacing.xl)
        .frame(maxWidth: .infinity)
    }

    private func openChat(with session: ClaudeSession) {
        coordinator.pendingChatAgentId = session.agentId
        coordinator.selectTab(.chat)
    }
}

// MARK: - A session

/// One session: its status, agent, project, first prompt and last activity. Tapping it opens the
/// chat with its agent. While Remote Control is on for it, it can also be opened in the Claude app.
struct SessionRow: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.openURL) private var openURL

    let session: ClaudeSession
    let onOpenChat: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
            Button(action: onOpenChat) {
                HStack(alignment: .top, spacing: CRTTheme.Spacing.sm) {
                    StatusDot(session.status.badge, size: 10, pulse: session.status == .working)
                        .padding(.top, 4)

                    VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxxs) {
                        HStack(spacing: CRTTheme.Spacing.xs) {
                            Text(session.status.label)
                                .font(CRTTheme.Typography.font(size: 10, weight: .bold))
                                .tracking(0.5)
                                .foregroundColor(session.status.badge.color)
                            Spacer(minLength: 0)
                            Text(ServerTime.age(of: session.lastActivityAt))
                                .font(CRTTheme.Typography.font(size: 10))
                                .foregroundColor(theme.dim)
                        }

                        HStack(spacing: CRTTheme.Spacing.xs) {
                            CRTText(
                                session.agentId,
                                style: .body,
                                glowIntensity: .medium,
                                color: theme.colorPalette?.color(for: session.agentId) ?? theme.primary
                            )
                            Text(session.place.uppercased())
                                .font(CRTTheme.Typography.font(size: 8, weight: .bold))
                                .tracking(0.5)
                                .foregroundColor(theme.dim)
                                .padding(.horizontal, 4)
                                .padding(.vertical, 1)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 3)
                                        .stroke(theme.dim.opacity(0.4), lineWidth: 0.5)
                                )
                        }

                        Text(session.title ?? "No prompt yet")
                            .font(CRTTheme.Typography.font(size: 11))
                            .foregroundColor(theme.primary.opacity(session.title == nil ? 0.4 : 0.7))
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                    }

                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundColor(theme.dim)
                        .padding(.top, 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(session.agentId), \(session.status.label.lowercased()), \(session.place)")
            .accessibilityHint("Opens the chat")

            if let remote = session.remoteURL {
                Button {
                    openURL(remote)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 11))
                        Text("OPEN IN CLAUDE")
                            .font(CRTTheme.Typography.font(size: 10, weight: .bold))
                            .tracking(CRTTheme.Typography.letterSpacing)
                    }
                    .foregroundColor(theme.primary)
                    .padding(.horizontal, CRTTheme.Spacing.sm)
                    .padding(.vertical, CRTTheme.Spacing.xxs)
                    .overlay(
                        RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                            .stroke(theme.primary.opacity(0.4), lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .padding(.leading, 10 + CRTTheme.Spacing.sm)
            }
        }
        .padding(.vertical, CRTTheme.Spacing.sm)
        .padding(.horizontal, CRTTheme.Spacing.md)
        .background(theme.background.panel.opacity(0.3))
        .overlay(
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .stroke(theme.primary.opacity(session.isOpen ? 0.2 : 0.1), lineWidth: 1)
        )
        .cornerRadius(CRTTheme.CornerRadius.sm)
        .opacity(session.isOpen ? 1 : 0.7)
    }
}

// MARK: - Status

/// What a session's status looks like, the same on every screen.
extension ClaudeSession.Status {
    var label: String {
        switch self {
        case .working: return "WORKING"
        case .waiting: return "WAITING FOR YOU"
        case .finished: return "FINISHED"
        case .ended: return "ENDED"
        case .unknown: return "UNKNOWN"
        }
    }

    var badge: BadgeView.Style.StatusType {
        switch self {
        case .working: return .success
        case .waiting: return .warning
        case .finished: return .info
        case .ended, .unknown: return .offline
        }
    }
}
