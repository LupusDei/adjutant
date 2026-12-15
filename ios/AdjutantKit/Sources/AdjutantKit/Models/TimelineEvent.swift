import Foundation

/// A single event in the agent activity timeline.
/// Maps to the backend `TimelineEvent` interface from `types/events.ts`.
public struct TimelineEvent: Codable, Identifiable, Equatable {
    /// Unique event ID
    public let id: String
    /// Event type (status_change, progress_report, announcement, message_sent, task_created, task_updated, task_completed, task_deleted, coordinator_action)
    public let eventType: String
    /// Agent that triggered the event
    public let agentId: String
    /// Human-readable description of the action
    public let action: String
    /// Additional event-specific data
    public let detail: [String: AnyCodableValue]?
    /// Related task, if any. Events from before the task tracker may name an old bead here.
    public let taskId: String?
    /// Related message ID, if any
    public let messageId: String?
    /// ISO 8601 timestamp
    public let createdAt: String

    public init(
        id: String,
        eventType: String,
        agentId: String,
        action: String,
        detail: [String: AnyCodableValue]? = nil,
        taskId: String? = nil,
        messageId: String? = nil,
        createdAt: String
    ) {
        self.id = id
        self.eventType = eventType
        self.agentId = agentId
        self.action = action
        self.detail = detail
        self.taskId = taskId
        self.messageId = messageId
        self.createdAt = createdAt
    }

    /// The related task, if it can still be opened.
    public var openableTaskId: String? {
        guard let taskId, taskId.hasPrefix("T-"), eventType != "task_deleted" else { return nil }
        return taskId
    }

    private static let dateFormatterWithFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let dateFormatterBasic = ISO8601DateFormatter()

    /// Parse the createdAt timestamp into a Date
    public var date: Date? {
        Self.dateFormatterWithFractional.date(from: createdAt)
            ?? Self.dateFormatterBasic.date(from: createdAt)
    }
}

/// Response from GET /api/events/timeline.
public struct TimelineResponse: Codable, Equatable {
    /// Timeline events in reverse chronological order
    public let events: [TimelineEvent]
    /// Whether more events are available for pagination
    public let hasMore: Bool

    public init(events: [TimelineEvent], hasMore: Bool) {
        self.events = events
        self.hasMore = hasMore
    }
}
