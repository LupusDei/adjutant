import SwiftUI
import Combine
import AdjutantKit

/// Bridge warm-session state shown on the overview status line (adj-202.10.3).
public enum BridgeWarmState {
    case ready    // a pre-warmed avatar session is provisioned + validated — a tap connects fast
    case warming  // a session is provisioning in the background right now
    case idle     // nothing warm — a tap will start a new session (~5s)
    case unknown  // not yet fetched / backend unreachable
}

/// ViewModel for the Swarm Overview page — aggregated global dashboard.
@MainActor
final class SwarmOverviewViewModel: ObservableObject {
    // MARK: - Published State

    @Published var overview: GlobalOverviewResponse?
    @Published var isLoading = false
    @Published var errorMessage: String?
    @Published var lastSuccessfulRefresh: Date?

    /// Whether the agents are being asked for news
    @Published var isBroadcasting = false

    /// Says for a moment how many agents have been asked
    @Published var broadcastResult: String?

    /// Recent timeline events for the overview
    @Published var timelineEvents: [TimelineEvent] = []

    /// What the agents of all projects need from the user. The banner above the agents shows it.
    @Published private(set) var openQuestions: [AgentQuestion] = []

    /// Bridge warm-session state for the overview status line (adj-202.10.3): is a pre-warmed
    /// avatar session READY, currently WARMING, or IDLE (a tap starts a new one)?
    @Published private(set) var bridgeWarmState: BridgeWarmState = .unknown

    // MARK: - Dependencies

    private let apiClient: APIClient
    private var refreshTimer: Timer?
    private var warmStatusTimer: Timer?
    private var isRefreshing = false

    // MARK: - Init

    init(apiClient: APIClient? = nil) {
        self.apiClient = apiClient ?? AppState.shared.apiClient
    }

    // MARK: - Lifecycle

    func onAppear() {
        Task {
            await refresh()
        }
        Task { await refreshBridgeWarmStatus() }
        // Guard against duplicate timers if onAppear fires multiple times
        refreshTimer?.invalidate()
        refreshTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            guard let self else { return }
            Task { @MainActor in
                await self.refresh()
            }
        }
        // A faster, lightweight poll JUST for the Bridge warm state so the status line reflects
        // idle → warming → ready promptly (the transition takes only ~5-7s).
        warmStatusTimer?.invalidate()
        warmStatusTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { [weak self] _ in
            guard let self else { return }
            Task { @MainActor in await self.refreshBridgeWarmStatus() }
        }
    }

    func onDisappear() {
        refreshTimer?.invalidate()
        refreshTimer = nil
        warmStatusTimer?.invalidate()
        warmStatusTimer = nil
    }

    // MARK: - Bridge warm status (adj-202.10.3)

    private struct WarmStatusDTO: Decodable { let state: String }

    /// The avatar endpoints live at the ORIGIN root (like BridgePrewarmer), so strip the API path.
    private static func warmStatusURL() -> URL? {
        guard var c = URLComponents(url: AppState.shared.apiBaseURL, resolvingAgainstBaseURL: false) else { return nil }
        c.path = "/avatar/warm-status"
        c.query = nil
        return c.url
    }

    /// Best-effort poll of the backend's warm-session state. NEVER throws into the UI.
    func refreshBridgeWarmStatus() async {
        guard let url = Self.warmStatusURL() else { return }
        do {
            var req = URLRequest(url: url)
            req.timeoutInterval = 6
            AccessKey.authorize(&req, with: AppState.shared.apiKey)
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { bridgeWarmState = .unknown; return }
            switch try JSONDecoder().decode(WarmStatusDTO.self, from: data).state {
            case "ready": bridgeWarmState = .ready
            case "warming": bridgeWarmState = .warming
            case "idle": bridgeWarmState = .idle
            default: bridgeWarmState = .unknown
            }
        } catch {
            bridgeWarmState = .unknown
        }
    }

    // MARK: - Data Loading

    func refresh() async {
        // Skip if a refresh is already in flight
        guard !isRefreshing else { return }
        isRefreshing = true
        defer { isRefreshing = false }

        let isFirstLoad = overview == nil
        if isFirstLoad {
            isLoading = true
        }
        defer { isLoading = false }

        do {
            async let overviewTask = apiClient.getGlobalOverview()
            async let timelineTask = apiClient.getTimelineEvents(limit: 20)

            let latest = try await overviewTask
            overview = latest
            AppState.shared.updateUnreadMailCount(latest.agents.reduce(0) { $0 + $1.unreadCount })
            errorMessage = nil
            lastSuccessfulRefresh = Date()

            // Timeline is best-effort — don't fail the whole refresh if it errors
            if let response = try? await timelineTask {
                timelineEvents = response.events
            }
        } catch {
            errorMessage = error.localizedDescription
        }

        // A question that was there a moment ago is better than none.
        if let latest = try? await apiClient.listQuestions() { openQuestions = latest }
    }

    // MARK: - Asking for news

    /// Asks every connected agent what it is doing.
    func triggerUpdate() async {
        isBroadcasting = true
        defer { isBroadcasting = false }

        do {
            let response = try await apiClient.broadcastStatusRequest()
            broadcastResult = "Asked \(response.count) agent\(response.count == 1 ? "" : "s")"
            // Auto-dismiss after 2 seconds
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            broadcastResult = nil
            await refresh()
        } catch {
            errorMessage = "The agents were not asked. \(error.localizedDescription)"
        }
    }

    func clearError() {
        errorMessage = nil
    }
}
