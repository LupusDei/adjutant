import SwiftUI
import AdjutantKit

/// Main tab bar view providing navigation between all main sections.
/// Features custom CRT-styled tab bar with glow effects and badge support.
struct MainTabView: View {
    @StateObject private var coordinator = AppCoordinator()
    @EnvironmentObject private var dependencyContainer: DependencyContainer
    @Environment(\.crtTheme) private var theme
    @ObservedObject private var appState = AppState.shared
    /// A tab's view is thrown away when you leave it. Kept here, the task list and a
    /// half-typed task are still there when you come back.
    @State private var tasksViewModel = TasksViewModel(apiClient: { AppState.shared.apiClient })
    @State private var chatSession = ChatSession()
    /// What the sessions wait on, kept for the whole app: the Sessions tab shows how many.
    @StateObject private var sessionPrompts = SessionPromptsViewModel()
    @StateObject private var keyboard = KeyboardObserver()
    /// The app-root Bridge host (adj-207.1.2). The LIVE button opens the Bridge
    /// through it, so the avatar surface is mounted above the tab bar and
    /// survives navigation — replacing the old full-screen `fullScreenCover`.
    var bridgeHost: BridgeHost?

    var body: some View {
        VStack(spacing: 0) {
            // Offline indicator (shows when network unavailable)
            OfflineIndicator()

            // Main content area with navigation
            TabContent(
                selectedTab: coordinator.selectedTab,
                coordinator: coordinator,
                tasksViewModel: tasksViewModel,
                chatSession: chatSession,
                sessionPrompts: sessionPrompts
            )
            .environmentObject(coordinator)

            // Custom tab bar — Projects moved into Settings; central LIVE button added (adj-202).
            // Above the keyboard it would only take room from what you are writing.
            if !keyboard.isVisible {
                CRTTabBar(
                    selectedTab: $coordinator.selectedTab,
                    unreadCount: appState.unreadMailCount,
                    waitingPrompts: sessionPrompts.count,
                    visibleTabs: AppTab.allCases.filter { $0 != .projects },
                    // The LIVE tab is the single way in and out of the Bridge
                    // (adj-207.2.12): open cold, reveal when hidden, or minimize when
                    // shown. `isBridgeLive` drives the live indicator (glows even while
                    // the Bridge is minimized-to-hidden in the background).
                    onLive: { bridgeHost?.toggleFromLiveTab() },
                    isLive: bridgeHost?.isBridgeLive ?? false
                )
            }
        }
        .background(theme.background.screen)
        .environmentObject(coordinator)
        .onChange(of: coordinator.selectedTab) { hideKeyboard() }
        .onChange(of: appState.apiBaseURL) { forgetOldServer() }
        .onChange(of: appState.apiKey) { forgetOldServer() }
        .task {
            // Deferred setup: start Combine notification observers for deep linking
            coordinator.start()
            sessionPrompts.connect()
            // Start network monitoring
            NetworkMonitor.shared.configure()
        }
    }

    /// What the app keeps while you move between tabs came from the old server. Everything
    /// else is loaded again when you go there.
    private func forgetOldServer() {
        coordinator.closePages(exceptIn: .settings)
        tasksViewModel = TasksViewModel(apiClient: { AppState.shared.apiClient })
        chatSession = ChatSession()
        sessionPrompts.reconnect()
        DataSyncService.shared.forgetCrew()
        ResponseCache.shared.clear()
    }
}

// MARK: - Tab Content

/// Container for the content of each tab with navigation support.
/// Uses lazy rendering: only the selected tab's view body is evaluated.
/// Previously-visited tabs are kept alive to preserve navigation state,
/// but hidden tabs use EmptyView to avoid re-rendering on data updates.
private struct TabContent: View {
    let selectedTab: AppTab
    @ObservedObject var coordinator: AppCoordinator
    let tasksViewModel: TasksViewModel
    let chatSession: ChatSession
    let sessionPrompts: SessionPromptsViewModel
    @ObservedObject private var appState = AppState.shared

    /// Tracks which tabs have been visited so their NavigationStack is preserved.
    @State private var visitedTabs: Set<AppTab> = [.overview]

    var body: some View {
        ZStack {
            ForEach(AppTab.allCases) { tab in
                NavigationStack(path: coordinator.pathBinding(for: tab)) {
                    // Only render the tab's real content if it's selected or was previously visited.
                    // Unvisited tabs get EmptyView — zero rendering cost.
                    // Hidden (visited but not selected) tabs keep their NavigationStack alive
                    // but their view body is not re-evaluated on @Published changes because
                    // the tab content is wrapped in a Group that SwiftUI can skip.
                    if selectedTab == tab {
                        tabView(for: tab)
                            // Their headers are their own. Without this, an empty bar stays
                            // behind after coming back from a detail screen.
                            .toolbar(.hidden, for: .navigationBar)
                            .navigationDestination(for: AppRoute.self) { route in
                                destinationView(for: route)
                            }
                    } else if visitedTabs.contains(tab) {
                        // Keep NavigationStack alive but use a lightweight placeholder
                        // that doesn't subscribe to any @Published data
                        Color.clear
                            .toolbar(.hidden, for: .navigationBar)
                            .navigationDestination(for: AppRoute.self) { route in
                                destinationView(for: route)
                            }
                    }
                }
                .opacity(selectedTab == tab ? 1 : 0)
                .allowsHitTesting(selectedTab == tab)
            }
        }
        .animation(nil, value: selectedTab)
        .onChange(of: selectedTab) { _, newTab in
            visitedTabs.insert(newTab)
        }
    }

    @ViewBuilder
    private func tabView(for tab: AppTab) -> some View {
        switch tab {
        case .overview:
            SwarmOverviewView()
        case .chat:
            ChatShellView(session: chatSession)
        case .crew:
            SessionsTabView(prompts: sessionPrompts) { member in
                coordinator.navigateReplacingPath(to: .agentDetail(member: member))
            }
        case .projects:
            ProjectsListView(
                apiClient: AppState.shared.apiClient,
                onSelectProject: { project in
                    coordinator.navigateReplacingPath(to: .projectDetail(project: project))
                }
            )
        case .tasks:
            TasksView(viewModel: tasksViewModel)
        case .timeline:
            TimelineView()
        case .proposals:
            ProposalsView()
        case .settings:
            SettingsView()
        }
    }

    @ViewBuilder
    private func destinationView(for route: AppRoute) -> some View {
        switch route {
        case .agentDetail(let member):
            AgentDetailView(member: member)
        case .agentDetailById(let id):
            AgentDetailByIdView(agentId: id)
        case .taskDetail(let id):
            TaskDetailView(taskId: id)
                .id(id)
        case .proposalDetail(let id):
            ProposalDetailView(proposalId: id)
        case .proposalWebView(let id):
            ProposalPageView(proposalId: id)
        case .projectDetail(let project):
            SwarmProjectDetailView(project: project)
        case .themeSettings, .voiceSettings:
            SettingsView()
        case .openQuestions:
            // Open Questions triage screen (adj-181.5 / US4).
            // Accessible via deep-link `adjutant://questions` (question:new APNS push).
            OpenQuestionsView(viewModel: OpenQuestionsViewModel(apiClient: AppState.shared.apiClient))
        default:
            EmptyView()
        }
    }
}

// MARK: - CRT Tab Bar

/// Custom tab bar with CRT phosphor styling and glow effects.
struct CRTTabBar: View {
    @Environment(\.crtTheme) private var theme
    @ObservedObject private var appState = AppState.shared
    @Binding var selectedTab: AppTab
    let unreadCount: Int
    /// The prompts and questions of sessions that wait for an answer, on the Sessions tab.
    var waitingPrompts: Int = 0
    var visibleTabs: [AppTab] = AppTab.allCases
    /// Action for the central, prominent LIVE button (opens the Adjutant avatar). adj-202.
    var onLive: () -> Void = {}
    /// Whether a Bridge session is currently live (incl. minimized-to-hidden) —
    /// drives the LIVE button's live indicator (adj-207.2.12).
    var isLive: Bool = false

    var body: some View {
        let mid = visibleTabs.count / 2
        return HStack(spacing: 0) {
            ForEach(Array(visibleTabs.prefix(mid))) { tab in
                tabItem(tab)
            }
            LiveTabButton(action: onLive, isLive: isLive)
            ForEach(Array(visibleTabs.suffix(from: mid))) { tab in
                tabItem(tab)
            }
        }
        .padding(.top, CRTTheme.Spacing.xs)
        .padding(.bottom, CRTTheme.Spacing.sm)
        .background(tabBarBackground)
    }

    private func tabItem(_ tab: AppTab) -> some View {
        CRTTabBarItem(
            tab: tab,
            isSelected: selectedTab == tab,
            badgeCount: tab == .chat ? unreadCount : (tab == .crew ? waitingPrompts : 0)
        ) {
            selectedTab = tab
        }
    }

    private var tabBarBackground: some View {
        theme.background.panel
            .overlay(
                Rectangle()
                    .frame(height: 1)
                    .foregroundColor(theme.primary.opacity(0.3)),
                alignment: .top
            )
            .shadow(color: theme.primary.opacity(0.1), radius: 8, y: -4)
    }
}

// MARK: - Live Tab Button

/// Central, prominent "LIVE" button — opens the Adjutant avatar (adj-202). ~20% larger than
/// the standard tab items, using the avatar's face (88×88 asset) as its icon.
private struct LiveTabButton: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let action: () -> Void
    /// A Bridge session is live (incl. minimized-to-hidden) — the button doubles
    /// as the live indicator + the show/hide toggle (adj-207.2.12).
    var isLive: Bool = false

    @State private var pulse = false

    var body: some View {
        Button(action: action) {
            VStack(spacing: CRTTheme.Spacing.xxs) {
                Image("LiveAvatarIcon")
                    .resizable()
                    .aspectRatio(contentMode: .fill)
                    .frame(width: 30, height: 30)
                    .clipShape(Circle())
                    .overlay(
                        // A brighter, thicker ring when live; a slow pulse draws the
                        // eye (disabled under Reduce Motion — the ring alone signals).
                        Circle().stroke(
                            isLive ? CRTTheme.State.success : theme.primary,
                            lineWidth: isLive ? 2.5 : 1.5
                        )
                    )
                    .scaleEffect(isLive && !reduceMotion && pulse ? 1.06 : 1.0)
                    .crtGlow(
                        color: isLive ? CRTTheme.State.success : theme.primary,
                        radius: isLive ? 9 : 6,
                        intensity: isLive ? 0.85 : 0.6
                    )
                    // A non-color, non-motion live cue: a small "on air" dot badge.
                    .overlay(alignment: .topTrailing) {
                        if isLive {
                            Circle()
                                .fill(CRTTheme.State.success)
                                .frame(width: 9, height: 9)
                                .overlay(Circle().stroke(theme.background.panel, lineWidth: 1.5))
                                .offset(x: 2, y: -2)
                                .accessibilityHidden(true)
                        }
                    }

                Text("LIVE")
                    .font(CRTTheme.Typography.font(size: 11, weight: .bold))
                    .tracking(CRTTheme.Typography.letterSpacing)
                    .foregroundColor(isLive ? CRTTheme.State.success : theme.primary)
                    .crtGlow(color: isLive ? CRTTheme.State.success : theme.primary, radius: 3, intensity: 0.5)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isLive
            ? "Bridge is live — tap to show or hide"
            : "Live — talk to the Adjutant")
        .accessibilityAddTraits(isLive ? [.isButton, .isSelected] : .isButton)
        .onAppear {
            guard isLive, !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1.3).repeatForever(autoreverses: true)) { pulse = true }
        }
        .onChange(of: isLive) { _, nowLive in
            if nowLive, !reduceMotion {
                withAnimation(.easeInOut(duration: 1.3).repeatForever(autoreverses: true)) { pulse = true }
            } else {
                pulse = false
            }
        }
    }
}

// MARK: - Tab Bar Item

/// Individual tab bar item with icon, label, and optional badge.
private struct CRTTabBarItem: View {
    @Environment(\.crtTheme) private var theme

    let tab: AppTab
    let isSelected: Bool
    let badgeCount: Int
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: CRTTheme.Spacing.xxs) {
                // Icon with badge overlay
                ZStack(alignment: .topTrailing) {
                    Image(systemName: tab.systemImage)
                        .font(.system(size: 20, weight: isSelected ? .semibold : .regular))
                        .foregroundColor(isSelected ? theme.primary : theme.dim)
                        .crtGlow(
                            color: theme.primary,
                            radius: isSelected ? 6 : 0,
                            intensity: isSelected ? 0.5 : 0
                        )

                    // Badge for unread count
                    if badgeCount > 0 {
                        UnreadBadge(badgeCount)
                            .offset(x: 8, y: -4)
                    }
                }
                .frame(height: 24)

                // Label
                Text(tab.title)
                    .font(CRTTheme.Typography.font(size: 9, weight: isSelected ? .bold : .medium))
                    .tracking(CRTTheme.Typography.letterSpacing)
                    .foregroundColor(isSelected ? theme.primary : theme.dim)
                    .crtGlow(
                        color: theme.primary,
                        radius: isSelected ? 3 : 0,
                        intensity: isSelected ? 0.4 : 0
                    )
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tab.title)
        .accessibilityValue(badgeCount > 0 ? "\(badgeCount)" : "")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityHint("Tab \(tab.rawValue + 1) of \(AppTab.allCases.count)")
    }
}

// MARK: - Preview

#Preview("Main Tab View") {
    MainTabView()
        .environmentObject(DependencyContainer())
}

#Preview("Tab Bar Only") {
    VStack {
        Spacer()
        CRTTabBar(selectedTab: .constant(.overview), unreadCount: 5)
    }
    .background(CRTTheme.ColorTheme.pipboy.background.screen)
}
