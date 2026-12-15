import Foundation

#if canImport(ActivityKit)
import ActivityKit
#endif

/// Activity attributes for Adjutant Live Activity on Lock Screen and Dynamic Island.
///
/// This struct defines the static attributes (unchanging data) and dynamic content state
/// (data that updates in real-time) for the Adjutant system status Live Activity.
#if os(iOS)
@available(iOS 16.1, *)
public struct AdjutantActivityAttributes: ActivityAttributes {

    /// Dynamic content state that updates during the Live Activity lifecycle.
    ///
    /// ContentState contains the real-time data displayed in the Live Activity,
    /// including active agents and the tasks they are on. Encoded, it has to stay under
    /// 4 KB, so it holds only the first few of each and counts the rest.
    public struct ContentState: Codable, Hashable {
        /// Number of unread chat messages for the user
        public let unreadMessageCount: Int

        public let agentCount: Int
        public let activeAgents: [AgentSummary]

        public let tasksInProgressCount: Int
        public let tasksInProgress: [TaskSummary]

        /// Tasks completed within the last hour
        public let recentlyCompleted: [TaskSummary]

        /// Timestamp of the last status update
        public let lastUpdated: Date

        public init(_ glance: StatusGlance, unreadMessageCount: Int = 0, lastUpdated: Date = Date()) {
            self.unreadMessageCount = unreadMessageCount
            agentCount = glance.agents.count
            activeAgents = Array(glance.agents.prefix(3))
            tasksInProgressCount = glance.tasksInProgress.count
            tasksInProgress = Array(glance.tasksInProgress.prefix(2))
            recentlyCompleted = Array(glance.recentlyCompleted.prefix(3))
            self.lastUpdated = lastUpdated
        }
    }

    /// Static identifier for this Live Activity type
    public static let activityIdentifier = "com.adjutant.status"

    /// Name of the instance (static, doesn't change during activity)
    public let townName: String

    public init(townName: String) {
        self.townName = townName
    }
}
#endif
