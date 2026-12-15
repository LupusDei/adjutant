//
//  LiveActivityService.swift
//  Adjutant
//
//  Service to start, update, and end Live Activities.
//  Manages activity lifecycle and state updates.
//

import Foundation
import Combine
import AdjutantKit

#if os(iOS)
import ActivityKit

// MARK: - Live Activity Service

/// Service for managing Adjutant Live Activities.
///
/// Handles starting, updating, and ending Live Activities that display
/// real-time Adjutant status on the lock screen and Dynamic Island.
@MainActor
public final class LiveActivityService: ObservableObject {

    // MARK: - Singleton

    public static let shared = LiveActivityService()

    // MARK: - Published Properties

    /// Whether Live Activities are supported on this device
    @Published public private(set) var isSupported: Bool = false

    /// Whether there's an active Live Activity running
    @Published public private(set) var hasActiveActivity: Bool = false

    /// The current activity ID if one is running
    @Published public private(set) var currentActivityId: String?

    // MARK: - Private Properties

    /// Reference to the current activity
    private var currentActivity: Activity<AdjutantActivityAttributes>?

    /// Cancellables for observation
    private var cancellables = Set<AnyCancellable>()

    /// Timer for activity state observation
    private var observationTask: Task<Void, Never>?

    /// Whether deferred setup (support check, state observation) has been performed
    private var isConfigured = false

    // MARK: - Initialization

    /// Lightweight init: does not perform ActivityKit queries or start observation tasks.
    /// Call `configure()` or any activity method to trigger deferred setup.
    private init() {
        // Intentionally empty - defer work to configure()
    }

    deinit {
        observationTask?.cancel()
    }

    /// Performs deferred setup: checks ActivityKit support and starts observing
    /// activity state changes. Called lazily before first activity operation.
    /// Safe to call multiple times (only runs once).
    func configure() {
        guard !isConfigured else { return }
        isConfigured = true
        checkSupport()
        resumeExistingActivity()
        observeActivityState()
    }

    // MARK: - Support Check

    /// Checks if Live Activities are supported on the current device
    private func checkSupport() {
        isSupported = ActivityAuthorizationInfo().areActivitiesEnabled
    }

    // MARK: - Activity Lifecycle

    /// Shows how things stand now. Starts the activity if there is none, which iOS only
    /// allows while the app is open.
    public func refresh() async throws {
        configure()
        guard isSupported else { return }
        let glance = try await AppState.shared.apiClient.getStatusGlance()
        await syncActivity(
            townName: "Adjutant",
            state: .init(glance, unreadMessageCount: AppState.shared.unreadMailCount)
        )
    }

    /// Starts a new Live Activity for the specified town.
    ///
    /// - Parameters:
    ///   - townName: The name of the town to monitor
    ///   - initialState: The initial state to display
    /// - Returns: The activity ID if successful, nil otherwise
    @discardableResult
    public func startActivity(
        townName: String,
        initialState: AdjutantActivityAttributes.ContentState
    ) async -> String? {
        configure() // Ensure support is checked before first use
        guard isSupported else {
            print("[LiveActivityService] Live Activities not supported")
            return nil
        }

        // End any existing activity first
        await endActivity()

        let attributes = AdjutantActivityAttributes(townName: townName)
        let activityContent = ActivityContent(
            state: initialState,
            staleDate: Date().addingTimeInterval(60 * 15) // 15 minutes
        )

        do {
            let activity = try Activity.request(
                attributes: attributes,
                content: activityContent,
                pushType: nil // No push updates for now
            )

            currentActivity = activity
            currentActivityId = activity.id
            hasActiveActivity = true

            print("[LiveActivityService] Started activity: \(activity.id)")
            return activity.id
        } catch {
            print("[LiveActivityService] Failed to start activity: \(error.localizedDescription)")
            return nil
        }
    }

    /// Updates the current Live Activity with new state.
    ///
    /// - Parameter state: The new state to display
    public func updateActivity(with state: AdjutantActivityAttributes.ContentState) async {
        guard let activity = currentActivity else {
            print("[LiveActivityService] No active activity to update")
            return
        }

        let activityContent = ActivityContent(
            state: state,
            staleDate: Date().addingTimeInterval(60 * 15) // 15 minutes
        )

        await activity.update(activityContent)
        print("[LiveActivityService] Updated activity: agents=\(state.agentCount), tasks=\(state.tasksInProgressCount)")
    }

    /// Ends the current Live Activity.
    ///
    /// - Parameter dismissalPolicy: How to dismiss the activity (default: immediate)
    public func endActivity(
        dismissalPolicy: ActivityUIDismissalPolicy = .immediate
    ) async {
        guard let activity = currentActivity else {
            return
        }

        await activity.end(nil, dismissalPolicy: dismissalPolicy)

        currentActivity = nil
        currentActivityId = nil
        hasActiveActivity = false

        print("[LiveActivityService] Ended activity")
    }

    /// Ends all active Live Activities for this app.
    public func endAllActivities() async {
        for activity in Activity<AdjutantActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }

        currentActivity = nil
        currentActivityId = nil
        hasActiveActivity = false

        print("[LiveActivityService] Ended all activities")
    }

    // MARK: - State Observation

    /// Observes the activity state for changes
    private func observeActivityState() {
        observationTask = Task { [weak self] in
            // Monitor authorization changes
            for await enabled in ActivityAuthorizationInfo().activityEnablementUpdates {
                await MainActor.run {
                    self?.isSupported = enabled
                    if !enabled {
                        Task {
                            await self?.endAllActivities()
                        }
                    }
                }
            }
        }
    }

    /// Picks up the activity of an earlier launch, so that there is never a second one.
    private func resumeExistingActivity() {
        let activities = Activity<AdjutantActivityAttributes>.activities
        guard let existingActivity = activities.first else { return }
        currentActivity = existingActivity
        currentActivityId = existingActivity.id
        hasActiveActivity = true
        print("[LiveActivityService] Resumed existing activity: \(existingActivity.id)")

        for extra in activities.dropFirst() {
            Task { await extra.end(nil, dismissalPolicy: .immediate) }
        }
    }

    // MARK: - Convenience Methods

    /// Starts or updates the activity based on current state.
    ///
    /// If no activity exists, starts a new one. Otherwise, updates the existing one.
    ///
    /// - Parameters:
    ///   - townName: The town name (used for new activities)
    ///   - state: The state to display
    public func syncActivity(
        townName: String,
        state: AdjutantActivityAttributes.ContentState
    ) async {
        configure() // Ensure support is checked before first use
        if hasActiveActivity {
            await updateActivity(with: state)
        } else {
            await startActivity(townName: townName, initialState: state)
        }
    }
}

// MARK: - Live Activity Error

/// Errors that can occur during Live Activity operations
public enum LiveActivityError: LocalizedError {
    case notSupported
    case alreadyActive
    case noActiveActivity
    case startFailed(Error)
    case updateFailed(Error)

    public var errorDescription: String? {
        switch self {
        case .notSupported:
            return "Live Activities are not supported on this device"
        case .alreadyActive:
            return "A Live Activity is already running"
        case .noActiveActivity:
            return "No active Live Activity to update"
        case .startFailed(let error):
            return "Failed to start Live Activity: \(error.localizedDescription)"
        case .updateFailed(let error):
            return "Failed to update Live Activity: \(error.localizedDescription)"
        }
    }
}
#endif
