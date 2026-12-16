import Foundation
import Combine
import AdjutantKit
#if canImport(UIKit)
import UIKit
#endif

/// ViewModel for the Agent List feature.
/// Handles loading agents, filtering by project, and searching by name.
@MainActor
final class AgentListViewModel: BaseViewModel {
    // MARK: - Published Properties

    /// All crew members from the API
    @Published private(set) var allCrewMembers: [CrewMember] = []

    /// Whether the server has said which agents there are
    @Published private(set) var hasLoaded = false

    /// Filtered and grouped crew members for display
    @Published private(set) var groupedCrewMembers: [AgentTypeGroup] = []

    /// Current search query
    @Published var searchText: String = "" {
        didSet { applyFilters() }
    }

    /// Current status filter (nil = all statuses)
    @Published var selectedStatus: CrewMemberStatus? {
        didSet { applyFilters() }
    }

    /// Count of agents per status (computed from allCrewMembers, ignoring filters)
    @Published private(set) var statusCounts: [CrewMemberStatus: Int] = [:]

    /// Who is working on what
    @Published private(set) var workload = TaskWorkload()

    /// All personas from the API
    @Published private(set) var personas: [Persona] = []

    // MARK: - Types

    /// Grouped crew members by agent type
    struct AgentTypeGroup: Identifiable {
        let type: AgentType
        let members: [CrewMember]

        var id: AgentType { type }

        var displayName: String {
            switch type {
            case .user: return "USERS"
            case .agent: return "AGENTS"
            }
        }

        /// Sort order for display
        var sortOrder: Int {
            switch type {
            case .agent: return 0
            case .user: return 1
            }
        }
    }

    // MARK: - Dependencies

    private let apiClient: APIClient
    private let dataSync: DataSyncService

    // MARK: - Initialization

    init(apiClient: APIClient? = nil, dataSync: DataSyncService? = nil) {
        self.apiClient = apiClient ?? AppState.shared.apiClient
        self.dataSync = dataSync ?? .shared
        super.init()
        setupDataSyncObserver()
    }

    /// Follows the agents and tasks as they change
    private func setupDataSyncObserver() {
        dataSync.$crew
            .sink { [weak self] newCrew in
                guard let self else { return }
                self.allCrewMembers = newCrew
                self.applyFilters()
            }
            .store(in: &cancellables)

        dataSync.$hasLoadedCrew
            .sink { [weak self] in self?.hasLoaded = $0 }
            .store(in: &cancellables)

        dataSync.$crewError
            .sink { [weak self] in self?.errorMessage = $0 }
            .store(in: &cancellables)

        dataSync.tasksChanged
            .sink { [weak self] in Task { await self?.loadWorkload() } }
            .store(in: &cancellables)
    }

    // MARK: - Lifecycle

    override func onAppear() {
        super.onAppear()
        dataSync.subscribeCrew()
        Task {
            await loadWorkload()
            await fetchPersonas()
        }
    }

    override func onDisappear() {
        super.onDisappear()
        dataSync.unsubscribeCrew()
    }

    // MARK: - Data Loading

    override func refresh() async {
        await performAsync(showLoading: !hasLoaded) {
            await self.dataSync.refreshCrew()
        }
        await loadWorkload()
        await fetchPersonas()
    }

    /// Fetches personas for the roster section
    func fetchPersonas() async {
        do {
            let fetched = try await apiClient.getPersonas()
            personas = fetched
        } catch {
            // Non-critical: silently fail, leave personas empty
            print("[AgentListViewModel] Persona fetch failed: \(error.localizedDescription)")
        }
    }

    /// Loads who is working on what. The list is useful without it, so a failure is silent.
    private func loadWorkload() async {
        guard let openTasks = try? await apiClient.listTasks() else { return }
        workload = TaskWorkload(openTasks: openTasks)
    }

    // MARK: - Filtering

    /// Apply search, project, and status filters to create grouped display data
    private func applyFilters() {
        // Update status counts from full unfiltered list
        updateStatusCounts()

        var filtered = allCrewMembers

        // Apply status filter
        if let status = selectedStatus {
            filtered = filtered.filter { $0.status == status }
        }

        // Apply search filter
        if !searchText.isEmpty {
            let query = searchText.lowercased()
            filtered = filtered.filter { member in
                member.name.lowercased().contains(query) ||
                member.id.lowercased().contains(query) ||
                (member.currentTask?.lowercased().contains(query) ?? false)
            }
        }

        // Group by type and sort
        let grouped = Dictionary(grouping: filtered) { $0.type }
        groupedCrewMembers = grouped.map { type, members in
            AgentTypeGroup(
                type: type,
                members: members.sorted { $0.name.lowercased() < $1.name.lowercased() }
            )
        }
        .sorted { $0.sortOrder < $1.sortOrder }
    }

    /// Update status counts from the full agent list (ignoring filters)
    private func updateStatusCounts() {
        var counts: [CrewMemberStatus: Int] = [:]
        for member in allCrewMembers {
            counts[member.status, default: 0] += 1
        }
        statusCounts = counts
    }

    /// Clear all filters
    func clearFilters() {
        searchText = ""
        selectedStatus = nil
    }

    // MARK: - Agent Actions

    /// Terminates an agent's session
    /// - Parameter member: The crew member to terminate
    /// - Returns: True if termination was successful
    @discardableResult
    func terminateAgent(_ member: CrewMember) async -> Bool {
        guard let session = member.sessionId else { return false }

        do {
            _ = try await apiClient.killSession(id: session)

            #if canImport(UIKit)
            let feedback = UINotificationFeedbackGenerator()
            feedback.notificationOccurred(.success)
            #endif

            await refresh()
            return true
        } catch {
            handleError(error)
            return false
        }
    }

    // MARK: - Computed Properties

    /// Total count of displayed crew members
    var displayedCount: Int {
        groupedCrewMembers.reduce(0) { $0 + $1.members.count }
    }

    /// Whether any filters are active
    var hasActiveFilters: Bool {
        !searchText.isEmpty || selectedStatus != nil
    }
}
