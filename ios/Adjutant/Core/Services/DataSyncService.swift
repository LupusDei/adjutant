import Combine
import Foundation
import WidgetKit

import AdjutantKit

/// Keeps the list of agents current, and says when tasks may have changed.
///
/// The server announces changes over a live stream. While the stream is down, the agents
/// are polled for as long as a screen shows them.
@MainActor
public final class DataSyncService: ObservableObject {

    public static let shared = DataSyncService()

    @Published public private(set) var crew: [CrewMember] = []
    /// Whether the server has said which agents there are.
    @Published public private(set) var hasLoadedCrew = false
    /// Why the agents couldn't be loaded the last time.
    @Published public private(set) var crewError: String?

    /// Fires when tasks may have changed on the server.
    public let tasksChanged = PassthroughSubject<Void, Never>()

    private static let agentEvents: Set = ["agent_status", "mcp_agent_connected", "mcp_agent_disconnected"]
    private static let taskEvents: Set = ["task_update"]

    private let eventStream = EventStreamService.shared
    private var subscriptions = Set<AnyCancellable>()
    private var hasStarted = false
    private var isStreamConnected = false

    private var crewSubscriberCount = 0
    private var crewPolling: Task<Void, Never>?
    private var isFetchingCrew = false
    private var crewChangedMeanwhile = false
    private var serverChanges = 0
    private let loadAgents: @MainActor () async throws -> [CrewMember]

    private let widgetsAreStale = PassthroughSubject<Void, Never>()

    /// The app uses `shared`; tests make their own.
    init(
        loadAgents: @escaping @MainActor () async throws -> [CrewMember] = {
            try await AppState.shared.apiClient.getAgents()
        }
    ) {
        self.loadAgents = loadAgents
    }

    // MARK: - Live stream

    /// Starts listening for changes. Call it once the first screen is up, so that it does
    /// not hold up the launch. Safe to call again.
    public func start() {
        guard !hasStarted else { return }
        hasStarted = true

        eventStream.$state
            .map { $0 == .connected }
            .removeDuplicates()
            .sink { [weak self] in self?.streamChanged(isConnected: $0) }
            .store(in: &subscriptions)

        // An agent whose connection keeps dropping announces itself every second.
        events(Self.agentEvents, atMostEvery: .seconds(5))
            .sink { [weak self] in Task { await self?.refreshCrew() } }
            .store(in: &subscriptions)

        events(Self.taskEvents, atMostEvery: .milliseconds(500))
            .sink { [weak self] in self?.announceTaskChange() }
            .store(in: &subscriptions)

        // Changes come in bursts, and every refresh costs a few requests.
        widgetsAreStale
            .throttle(for: .seconds(30), scheduler: DispatchQueue.main, latest: true)
            .sink { [weak self] in self?.refreshWidgets() }
            .store(in: &subscriptions)
    }

    public func startEventStream() {
        eventStream.start()
    }

    public func stopEventStream() {
        eventStream.stop()
    }

    /// The moments any of these events arrived: the first at once, and the rest of a burst
    /// as one more after the interval.
    private func events(
        _ names: Set<String>,
        atMostEvery interval: DispatchQueue.SchedulerTimeType.Stride
    ) -> some Publisher<Void, Never> {
        eventStream.eventSubject
            .filter { names.contains($0.event) }
            .map { _ in }
            .throttle(for: interval, scheduler: DispatchQueue.main, latest: true)
    }

    private func streamChanged(isConnected: Bool) {
        isStreamConnected = isConnected
        updateCrewPolling()
        // Whatever happened while the stream was down is not replayed.
        if isConnected {
            Task { await refreshCrew() }
            announceTaskChange()
        }
    }

    private func announceTaskChange() {
        tasksChanged.send()
        widgetsAreStale.send()
    }

    // MARK: - Agents

    /// Call when a screen that shows agents appears.
    public func subscribeCrew() {
        crewSubscriberCount += 1
        updateCrewPolling()
        if isStreamConnected {
            Task { await refreshCrew() }
        }
    }

    /// Call when that screen goes away.
    public func unsubscribeCrew() {
        crewSubscriberCount = max(0, crewSubscriberCount - 1)
        updateCrewPolling()
    }

    /// Loads the agents now.
    public func refreshCrew() async {
        // The answer to a request under way may not include the latest change: ask again.
        guard !isFetchingCrew else {
            crewChangedMeanwhile = true
            return
        }
        isFetchingCrew = true
        defer { isFetchingCrew = false }
        repeat {
            crewChangedMeanwhile = false
            await fetchCrew()
        } while crewChangedMeanwhile
    }

    /// Drops the agents of the server the app was using before. An answer it still owes
    /// does not count, and the new server is asked instead.
    public func forgetCrew() {
        crew = []
        hasLoadedCrew = false
        crewError = nil
        serverChanges += 1
        crewChangedMeanwhile = isFetchingCrew
    }

    private func fetchCrew() async {
        let changesBefore = serverChanges
        let latest: [CrewMember]
        do {
            latest = try await loadAgents()
        } catch {
            let isCancelled = error is CancellationError || error as? APIClientError == .cancelled
            if serverChanges == changesBefore, !isCancelled { crewError = error.localizedDescription }
            return
        }
        guard serverChanges == changesBefore else { return }
        hasLoadedCrew = true
        if crewError != nil { crewError = nil }
        guard latest != crew else { return }
        crew = latest
        widgetsAreStale.send()
        adjustCommunicationPriority()
    }

    /// Polls faster while agents are busy. "Polling only" is the user's choice and stays.
    private func adjustCommunicationPriority() {
        let hasActiveAgents = crew.contains { $0.status == .working || $0.status == .blocked }
        switch AppState.shared.communicationPriority {
        case .efficient where hasActiveAgents: AppState.shared.communicationPriority = .realTime
        case .realTime where !hasActiveAgents: AppState.shared.communicationPriority = .efficient
        default: break
        }
    }

    private func updateCrewPolling() {
        guard crewSubscriberCount > 0, !isStreamConnected else {
            crewPolling?.cancel()
            crewPolling = nil
            return
        }
        guard crewPolling == nil else { return }
        crewPolling = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refreshCrew()
                try? await Task.sleep(for: Self.pollingInterval)
            }
        }
    }

    private static var pollingInterval: Duration {
        switch AppState.shared.communicationPriority {
        case .realTime: return .seconds(10)
        case .efficient: return .seconds(30)
        case .pollingOnly: return .seconds(120)
        }
    }

    // MARK: - Widgets

    /// Brings the widget and the Live Activity up to date.
    private func refreshWidgets() {
        WidgetCenter.shared.reloadTimelines(ofKind: "AdjutantWidget")
        #if os(iOS)
        Task { try? await LiveActivityService.shared.refresh() }
        #endif
    }
}
