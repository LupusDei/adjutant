import AdjutantKit
import SwiftUI

/// The Claude Code sessions that report to Adjutant through the plugin's hooks, open ones first,
/// below what they wait on: their permission prompts and questions. Sessions are started in the
/// Claude apps or here. Tapping one opens the chat with its agent, and what is written there
/// reaches the session when it next stops.
struct SessionsView: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator
    @StateObject private var viewModel = SessionsViewModel(apiClient: { AppState.shared.apiClient })
    @StateObject private var live = LiveConnection()
    /// The prompts and questions, kept by the tab bar for its count.
    @ObservedObject var prompts: SessionPromptsViewModel

    @State private var isStarting = false
    @State private var personaFor: ClaudeSession?
    @State private var stopping: ClaudeSession?
    /// Why stopping a session or giving it a persona didn't work.
    @State private var problem: String?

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
        // What happened while the connection was down is lost. A change of state, not a
        // subscription: `onReceive` subscribes again each time the view is drawn, and the state
        // publisher then repeats "connected", which reloaded the list about a hundred times a second.
        .onChange(of: live.state) { _, state in
            if state == .connected { Task { await viewModel.load() } }
        }
        .sheet(isPresented: $isStarting) {
            StartSessionSheet { started in viewModel.apply(started) }
        }
        .sheet(item: $personaFor) { session in
            SessionPersonaSheet(session: session, apiClient: { AppState.shared.apiClient }) { personaId in
                await viewModel.setPersona(of: session, to: personaId)
            }
        }
        .confirmationDialog(
            "Stop \(stopping?.agentId ?? "this session")?",
            isPresented: Binding(get: { stopping != nil }, set: { if !$0 { stopping = nil } }),
            titleVisibility: .visible,
            presenting: stopping
        ) { session in
            Button("Stop session", role: .destructive) {
                Task { problem = await viewModel.stop(session) }
            }
        } message: { _ in
            Text("Claude Code ends on the Mac. Its conversation stays, and a persona can continue it later.")
        }
        .alert("Not done", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(problem ?? "")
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
            Button {
                isStarting = true
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "plus")
                        .font(.system(size: 11, weight: .bold))
                    Text("START")
                        .font(CRTTheme.Typography.font(size: 11, weight: .bold))
                        .tracking(CRTTheme.Typography.letterSpacing)
                }
                .foregroundColor(theme.primary)
                .padding(.horizontal, CRTTheme.Spacing.sm)
                .padding(.vertical, CRTTheme.Spacing.xxs)
                .overlay(
                    RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                        .stroke(theme.primary.opacity(0.6), lineWidth: 1)
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Start session")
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
            ScrollViewReader { scroller in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                    SessionPromptsSection(viewModel: prompts, onOpenChat: openChat(withAgent:))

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
                        SessionRow(
                            session: session,
                            onOpenChat: { openChat(with: session) },
                            onPersona: { personaFor = session },
                            onStop: { stopping = session }
                        )
                    }

                    if !viewModel.ended.isEmpty {
                        CRTText("ENDED TODAY", style: .caption, glowIntensity: .subtle, color: theme.dim)
                            .padding(.top, CRTTheme.Spacing.sm)
                        ForEach(viewModel.ended) { session in
                            SessionRow(session: session) { openChat(with: session) }
                                // A session that ends moves here from the open list above. Without
                                // an identity of its own here, the lazy stack kept drawing the open
                                // row, still "waiting" and with its STOP button.
                                .id("ended-\(session.id)")
                        }
                    }
                }
                .padding(CRTTheme.Spacing.md)
            }
            .pullToRefresh {
                await viewModel.load()
                await prompts.load()
            }
            // A push or a link to a prompt: show it, or say that it was settled already.
            .task(id: coordinator.pendingPromptId) {
                guard let id = coordinator.pendingPromptId else { return }
                await prompts.focus(on: id)
                coordinator.pendingPromptId = nil
                if prompts.focusedPromptId == id {
                    withAnimation { scroller.scrollTo(id, anchor: .top) }
                    try? await Task.sleep(for: .seconds(4))
                    prompts.clearFocus()
                }
            }
            }
        }
    }

    private var emptyView: some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            Image(systemName: "terminal")
                .font(.system(size: 48))
                .foregroundColor(theme.dim)
            CRTText("NO SESSIONS YET", style: .subheader, glowIntensity: .subtle, color: theme.dim)
            CRTText(
                "Start one here, or start Claude Code with the Adjutant plugin in one of your projects, and it shows up here.",
                style: .body, glowIntensity: .none, color: theme.dim.opacity(0.6)
            )
            .multilineTextAlignment(.center)
        }
        .padding(CRTTheme.Spacing.xl)
        .frame(maxWidth: .infinity)
    }

    private func openChat(with session: ClaudeSession) {
        openChat(withAgent: session.agentId)
    }

    private func openChat(withAgent agentId: String) {
        coordinator.pendingChatAgentId = agentId
        coordinator.selectTab(.chat)
    }
}

// MARK: - A session

/// One session: its status, agent, project, first prompt and last activity, its persona, and
/// whether Adjutant started it and how it asks permission. Tapping it opens the chat with its
/// agent. While Remote Control is on for it, it can also be opened in the Claude app. An open one
/// can be given a persona, and one that Adjutant started can be stopped.
struct SessionRow: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.openURL) private var openURL

    let session: ClaudeSession
    let onOpenChat: () -> Void
    var onPersona: (() -> Void)?
    var onStop: (() -> Void)?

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
            .accessibilityLabel(accessibilityLabel)
            .accessibilityHint("Opens the chat")

            if session.persona != nil || session.startedByAdjutant {
                HStack(spacing: CRTTheme.Spacing.xs) {
                    if let persona = session.persona {
                        tag(persona.name.uppercased(), icon: "person.fill", color: theme.primary)
                    }
                    if session.startedByAdjutant {
                        tag(
                            startedLabel,
                            icon: "bolt.horizontal",
                            color: session.permissionMode == .bypass ? CRTTheme.State.warning : theme.dim
                        )
                    }
                }
                .padding(.leading, 10 + CRTTheme.Spacing.sm)
            }

            if session.remoteURL != nil || (session.isOpen && (onPersona != nil || onStop != nil)) {
                HStack(spacing: CRTTheme.Spacing.xs) {
                    if let remote = session.remoteURL {
                        action("OPEN IN CLAUDE", icon: "arrow.up.right.square", color: theme.primary) { openURL(remote) }
                    }
                    if session.isOpen, let onPersona {
                        action("PERSONA", icon: "person.crop.circle", color: theme.primary, perform: onPersona)
                            .accessibilityLabel(session.persona == nil ? "Give persona" : "Change or remove persona")
                    }
                    if session.isOpen && session.startedByAdjutant, let onStop {
                        action("STOP", icon: "stop.fill", color: CRTTheme.State.error, perform: onStop)
                            .accessibilityLabel("Stop session")
                    }
                }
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

extension SessionRow {
    /// "STARTED BY ADJUTANT · ASKS", with the mode in the web app's words.
    var startedLabel: String {
        switch session.permissionMode {
        case .ask?: return "STARTED BY ADJUTANT · ASKS"
        case .auto?: return "STARTED BY ADJUTANT · AUTO"
        case .bypass?: return "STARTED BY ADJUTANT · BYPASS"
        case nil: return "STARTED BY ADJUTANT"
        }
    }

    private var accessibilityLabel: String {
        var parts = [session.agentId, session.status.label.lowercased(), session.place]
        if let persona = session.persona { parts.append("persona \(persona.name)") }
        if session.startedByAdjutant { parts.append(startedLabel.lowercased()) }
        return parts.joined(separator: ", ")
    }

    private func tag(_ text: String, icon: String, color: Color) -> some View {
        HStack(spacing: 3) {
            Image(systemName: icon)
                .font(.system(size: 8))
            Text(text)
                .font(CRTTheme.Typography.font(size: 8, weight: .bold))
                .tracking(0.5)
        }
        .foregroundColor(color)
        .padding(.horizontal, 4)
        .padding(.vertical, 1)
        .overlay(
            RoundedRectangle(cornerRadius: 3)
                .stroke(color.opacity(0.5), lineWidth: 0.5)
        )
    }

    private func action(_ title: String, icon: String, color: Color, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            HStack(spacing: 4) {
                Image(systemName: icon)
                    .font(.system(size: 11))
                Text(title)
                    .font(CRTTheme.Typography.font(size: 10, weight: .bold))
                    .tracking(CRTTheme.Typography.letterSpacing)
            }
            .foregroundColor(color)
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .padding(.vertical, CRTTheme.Spacing.xxs)
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(color.opacity(0.4), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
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
