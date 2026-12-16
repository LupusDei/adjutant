import Foundation
import SwiftUI
import Combine

/// Main application coordinator managing app-wide navigation.
@MainActor
final class AppCoordinator: Coordinator, ObservableObject {
    // MARK: - Published Properties

    /// Currently selected tab
    @Published var selectedTab: AppTab = .overview

    /// Sheet presentation state
    @Published var presentedSheet: SheetDestination?

    /// Alert presentation state
    @Published var presentedAlert: AlertDestination?

    // MARK: - Per-Tab Navigation Paths

    @Published var overviewPath = NavigationPath()
    @Published var chatPath = NavigationPath()
    @Published var agentsPath = NavigationPath()
    @Published var projectsPath = NavigationPath()
    @Published var tasksPath = NavigationPath()
    @Published var timelinePath = NavigationPath()
    @Published var proposalsPath = NavigationPath()
    @Published var settingsPath = NavigationPath()

    var path: NavigationPath {
        get { getPath(for: selectedTab) }
        set { setPath(newValue, for: selectedTab) }
    }

    private func getPath(for tab: AppTab) -> NavigationPath {
        switch tab {
        case .overview: return overviewPath
        case .chat: return chatPath
        case .crew: return agentsPath
        case .projects: return projectsPath
        case .tasks: return tasksPath
        case .timeline: return timelinePath
        case .proposals: return proposalsPath
        case .settings: return settingsPath
        }
    }

    private func setPath(_ newPath: NavigationPath, for tab: AppTab) {
        switch tab {
        case .overview: overviewPath = newPath
        case .chat: chatPath = newPath
        case .crew: agentsPath = newPath
        case .projects: projectsPath = newPath
        case .tasks: tasksPath = newPath
        case .timeline: timelinePath = newPath
        case .proposals: proposalsPath = newPath
        case .settings: settingsPath = newPath
        }
    }

    func pathBinding(for tab: AppTab) -> Binding<NavigationPath> {
        Binding(
            get: { [weak self] in self?.getPath(for: tab) ?? NavigationPath() },
            set: { [weak self] in self?.setPath($0, for: tab) }
        )
    }

    // MARK: - Private Properties

    private var cancellables = Set<AnyCancellable>()

    /// Whether Combine notification observers have been set up
    private var isStarted = false

    // MARK: - Initialization

    /// Lightweight init: only checks for pending deep links from cold start.
    /// Combine notification observers are deferred to `start()`.
    init() {
        if let agentId = NotificationService.shared.pendingDeepLinkAgentId {
            NotificationService.shared.pendingDeepLinkAgentId = nil
            pendingChatAgentId = agentId
            selectedTab = .chat
        }
        if let promptId = NotificationService.shared.pendingDeepLinkPromptId {
            NotificationService.shared.pendingDeepLinkPromptId = nil
            pendingPromptId = promptId
            selectedTab = .crew
        }
    }

    /// Sets up Combine notification observers for deep linking (navigateToMail,
    /// navigateToTask, navigateToChat). Call from `.task{}` or `.onAppear` in the
    /// hosting view. Safe to call multiple times (only runs once).
    func start() {
        guard !isStarted else { return }
        isStarted = true
        setupNotificationObservers()
    }

    // MARK: - Notification Deep Linking

    private func setupNotificationObservers() {
        // Handle mail notification taps → redirect to chat
        NotificationCenter.default.publisher(for: .navigateToMail)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.selectTab(.chat)
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: .navigateToTask)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                guard let taskId = notification.userInfo?["taskId"] as? String else { return }
                self?.showTask(taskId)
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: .navigateToChat)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                guard let agentId = notification.userInfo?["agentId"] as? String else { return }
                self?.handleChatNotificationTap(agentId: agentId)
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: .navigateToSessionPrompt)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                guard let promptId = notification.userInfo?["promptId"] as? String else { return }
                self?.showSessionPrompt(promptId)
            }
            .store(in: &cancellables)
    }

    /// The prompt of a session that a push or a link asked to show, until the Sessions tab shows it.
    @Published var pendingPromptId: String?

    func showSessionPrompt(_ id: String) {
        pendingPromptId = id
        selectTab(.crew)
    }

    private func showTask(_ id: String) {
        selectTab(.tasks)
        navigateReplacingPath(to: .taskDetail(id: id))
    }

    @Published var pendingChatAgentId: String?

    private func handleChatNotificationTap(agentId: String) {
        pendingChatAgentId = agentId
        selectTab(.chat)
    }

    // MARK: - Navigation

    func navigate(to route: AppRoute) {
        switch route {
        case .overview:
            selectTab(.overview)
        case .chat:
            selectTab(.chat)
        case .crew:
            selectTab(.crew)
        case .projects:
            selectTab(.projects)
        case .tasks:
            selectTab(.tasks)
        case .proposals:
            selectTab(.proposals)
        case .timeline:
            selectTab(.timeline)
        case .settings:
            selectTab(.settings)

        case .agentDetail, .agentDetailById, .taskDetail, .proposalDetail, .proposalWebView, .projectDetail:
            appendToCurrentPath(route)

        case .themeSettings, .voiceSettings:
            appendToCurrentPath(route)

        case .openQuestions:
            // Push Open Questions onto the current tab's nav stack.
            // Deep-link path: selectTab(.overview) → navigateReplacingPath(.openQuestions).
            appendToCurrentPath(route)
        }
    }

    func navigateReplacingPath(to route: AppRoute) {
        hideKeyboard()
        var newPath = NavigationPath()
        newPath.append(route)
        setPath(newPath, for: selectedTab)
    }

    private func appendToCurrentPath(_ route: AppRoute) {
        hideKeyboard()
        switch selectedTab {
        case .overview: overviewPath.append(route)
        case .chat: chatPath.append(route)
        case .crew: agentsPath.append(route)
        case .projects: projectsPath.append(route)
        case .tasks: tasksPath.append(route)
        case .timeline: timelinePath.append(route)
        case .proposals: proposalsPath.append(route)
        case .settings: settingsPath.append(route)
        }
    }

    func selectTab(_ tab: AppTab) {
        hideKeyboard()
        selectedTab = tab
    }

    func pop() {
        hideKeyboard()
        if !path.isEmpty {
            path.removeLast()
        }
    }

    func popToRoot() {
        hideKeyboard()
        setPath(NavigationPath(), for: selectedTab)
    }

    /// Returns every tab but one to its first screen.
    func closePages(exceptIn kept: AppTab) {
        for tab in AppTab.allCases where tab != kept {
            setPath(NavigationPath(), for: tab)
        }
    }

    // MARK: - Sheet Presentation

    func presentSheet(_ destination: SheetDestination) {
        presentedSheet = destination
    }

    func dismissSheet() {
        presentedSheet = nil
    }

    // MARK: - Alert Presentation

    func presentAlert(_ destination: AlertDestination) {
        presentedAlert = destination
    }

    func dismissAlert() {
        presentedAlert = nil
    }

    // MARK: - Deep Linking

    @discardableResult
    func handleDeepLink(_ url: URL) -> Bool {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: true),
              components.scheme == "adjutant" else {
            return false
        }

        switch components.host {
        case "chat":
            if let agentId = components.queryItems?.first(where: { $0.name == "agent" })?.value {
                pendingChatAgentId = agentId
            }
            selectTab(.chat)
            return true

        case "tasks":
            if let id = components.queryItems?.first(where: { $0.name == "id" })?.value {
                showTask(id)
            } else {
                selectTab(.tasks)
            }
            return true

        case "settings":
            selectTab(.settings)
            return true

        // A session's permission prompt or question: adjutant://sessions?prompt=<id>
        case "sessions":
            if let id = components.queryItems?.first(where: { $0.name == "prompt" })?.value {
                showSessionPrompt(id)
            } else {
                selectTab(.crew)
            }
            return true

        // Open Questions triage screen — linked from question:new APNS push (adj-181.5)
        case "questions":
            selectTab(.overview)
            navigateReplacingPath(to: .openQuestions)
            return true

        // Legacy deep links redirect to overview
        case "mail", "dashboard":
            selectTab(.overview)
            return true

        default:
            return false
        }
    }
}

// MARK: - Sheet Destinations

enum SheetDestination: Identifiable {
    case qrCode(url: String)

    var id: String {
        switch self {
        case .qrCode(let url):
            return "qrCode-\(url)"
        }
    }
}

// MARK: - Alert Destinations

enum AlertDestination: Identifiable {
    case error(title: String, message: String)
    case confirmation(title: String, message: String, onConfirm: () -> Void)

    var id: String {
        switch self {
        case .error(let title, _):
            return "error-\(title)"
        case .confirmation(let title, _, _):
            return "confirmation-\(title)"
        }
    }
}
