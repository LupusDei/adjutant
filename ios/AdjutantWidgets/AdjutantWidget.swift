//
//  AdjutantWidget.swift
//  AdjutantWidgets
//
//  Home screen widget for displaying Adjutant status information.
//  Supports small, medium, and large widget sizes.
//

import SwiftUI
import WidgetKit
import AdjutantKit

// MARK: - Widget Data Model

/// Timeline entry containing Adjutant status data for the widget.
struct AdjutantWidgetEntry: TimelineEntry {
    let date: Date
    let unreadMessageCount: Int
    /// Nil when the server cannot be reached.
    let glance: StatusGlance?

    var agents: [AgentSummary] { glance?.agents ?? [] }
    var tasksInProgress: [TaskSummary] { glance?.tasksInProgress ?? [] }
    var recentlyCompleted: [TaskSummary] { glance?.recentlyCompleted ?? [] }
    var isError: Bool { glance == nil }

    /// Aggregate status: green if any agent working, yellow if all idle, red if any blocked
    var aggregateStatus: AggregateStatus {
        if agents.contains(where: { $0.status == "blocked" }) { return .blocked }
        if agents.contains(where: { $0.status == "working" }) { return .working }
        return .idle
    }

    enum AggregateStatus {
        case working  // green - at least one agent working
        case idle     // yellow - all agents idle
        case blocked  // red - at least one agent blocked

        var color: Color {
            switch self {
            case .working: return .green
            case .idle: return .yellow
            case .blocked: return .red
            }
        }
    }

    static var placeholder: AdjutantWidgetEntry {
        AdjutantWidgetEntry(
            date: Date(),
            unreadMessageCount: 3,
            glance: StatusGlance(
                agents: [
                    AgentSummary(name: "obsidian", status: "working"),
                    AgentSummary(name: "onyx", status: "working"),
                    AgentSummary(name: "slate", status: "idle")
                ],
                tasksInProgress: [
                    TaskSummary(id: "T-12", title: "Add widget support", assignee: "obsidian"),
                    TaskSummary(id: "T-9", title: "Fix authentication", assignee: "onyx")
                ],
                recentlyCompleted: [
                    TaskSummary(id: "T-7", title: "Update models", assignee: "slate")
                ]
            )
        )
    }
}

// MARK: - Timeline Provider

/// Provides timeline entries for the Adjutant widget.
struct AdjutantWidgetProvider: TimelineProvider {
    /// App Group identifier for sharing data with the main app
    private static let appGroupIdentifier = "group.com.jmm.adjutant"

    func placeholder(in context: Context) -> AdjutantWidgetEntry {
        .placeholder
    }

    func getSnapshot(in context: Context, completion: @escaping (AdjutantWidgetEntry) -> Void) {
        if context.isPreview {
            completion(.placeholder)
        } else {
            Task {
                let entry = await fetchWidgetData()
                completion(entry)
            }
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<AdjutantWidgetEntry>) -> Void) {
        Task {
            let entry = await fetchWidgetData()
            // Refresh every 5 minutes
            let nextUpdate = Date().addingTimeInterval(5 * 60)
            let timeline = Timeline(entries: [entry], policy: .after(nextUpdate))
            completion(timeline)
        }
    }

    /// Read API configuration from shared App Groups UserDefaults
    private func getSharedAPIConfig() -> APIClientConfiguration {
        let sharedDefaults = UserDefaults(suiteName: Self.appGroupIdentifier)
        let baseURL: URL
        if let urlString = sharedDefaults?.string(forKey: "apiBaseURL"),
           let url = URL(string: urlString) {
            baseURL = url
        } else {
            baseURL = URL(string: "http://localhost:4201/api")!
        }
        let apiKey = sharedDefaults?.string(forKey: "apiKey")
        return APIClientConfiguration(baseURL: baseURL, apiKey: apiKey)
    }

    /// Fetch agents and tasks directly from the backend.
    private func fetchWidgetData() async -> AdjutantWidgetEntry {
        let client = APIClient(configuration: getSharedAPIConfig())
        async let glance = try? client.getStatusGlance()
        async let unread = try? client.getUnreadCounts()

        return await AdjutantWidgetEntry(
            date: Date(),
            unreadMessageCount: unread?.counts.reduce(0) { $0 + $1.count } ?? 0,
            glance: glance
        )
    }
}

// MARK: - Widget Configuration

/// Home screen widget for Adjutant status.
struct AdjutantWidget: Widget {
    let kind: String = "AdjutantWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: AdjutantWidgetProvider()) { entry in
            AdjutantWidgetView(entry: entry)
        }
        .configurationDisplayName("Adjutant Status")
        .description("See your agents and tasks at a glance.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

// MARK: - Widget Views

/// Main widget view that adapts to different sizes. The system adds the margins.
struct AdjutantWidgetView: View {
    @Environment(\.widgetFamily) var family
    var entry: AdjutantWidgetEntry

    var body: some View {
        switch family {
        case .systemSmall:
            SmallWidgetView(entry: entry)
        case .systemMedium:
            MediumWidgetView(entry: entry)
        case .systemLarge:
            LargeWidgetView(entry: entry)
        default:
            SmallWidgetView(entry: entry)
        }
    }
}

// MARK: - Offline View

/// Shown when the widget cannot reach the backend API.
private struct OfflineView: View {
    let date: Date
    let compact: Bool

    var body: some View {
        VStack(spacing: compact ? 6 : 10) {
            Image(systemName: "wifi.slash")
                .font(compact ? .title3 : .title2)
                .foregroundStyle(.secondary)

            Text("OFFLINE")
                .font(compact ? .caption : .subheadline)
                .fontWeight(.bold)
                .foregroundStyle(.primary)

            if !compact {
                Text("Cannot reach server")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            Text(date, style: .time)
                .font(.caption2)
                .foregroundStyle(.tertiary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .containerBackground(Color(.systemBackground), for: .widget)
    }
}

// MARK: - Small Widget

/// Compact view: aggregate status dot, agent count, count of tasks in progress.
private struct SmallWidgetView: View {
    let entry: AdjutantWidgetEntry

    var body: some View {
        if entry.isError {
            OfflineView(date: entry.date, compact: true)
        } else {
            normalContent
        }
    }

    private var normalContent: some View {
        VStack(alignment: .leading, spacing: 6) {
            // Aggregate status + title + unread badge
            HStack {
                Circle()
                    .fill(entry.aggregateStatus.color)
                    .frame(width: 10, height: 10)
                Text("Adjutant")
                    .font(.caption)
                    .fontWeight(.semibold)
                Spacer()
                UnreadBadge(count: entry.unreadMessageCount)
                    .font(.caption2)
            }

            Spacer()

            // Key metrics
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 4) {
                    Image(systemName: "person.2.fill")
                        .foregroundStyle(.green)
                        .font(.caption2)
                    Text("\(entry.agents.count)")
                        .font(.caption)
                        .fontWeight(.semibold)
                    Text("agents")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }

                HStack(spacing: 4) {
                    Image(systemName: "circle.fill")
                        .foregroundStyle(.blue)
                        .font(.caption2)
                    Text("\(entry.tasksInProgress.count)")
                        .font(.caption)
                        .fontWeight(.semibold)
                    Text("in progress")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }

                if !entry.recentlyCompleted.isEmpty {
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundStyle(.green)
                            .font(.caption2)
                        Text("\(entry.recentlyCompleted.count)")
                            .font(.caption)
                            .fontWeight(.semibold)
                        Text("completed")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
        .containerBackground(Color(.systemBackground), for: .widget)
    }
}

// MARK: - Medium Widget

/// Left side: agent names with status dots (up to 4 working/blocked).
/// Right side: tasks in progress, then recently completed ones.
private struct MediumWidgetView: View {
    let entry: AdjutantWidgetEntry

    /// Agents filtered to working/blocked only for the medium view
    private var workingOrBlockedAgents: [AgentSummary] {
        entry.agents.filter { $0.status == "working" || $0.status == "blocked" }
    }

    var body: some View {
        if entry.isError {
            OfflineView(date: entry.date, compact: false)
        } else {
            normalContent
        }
    }

    private var normalContent: some View {
        HStack(spacing: 12) {
            // Left: Agents + unread messages
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 4) {
                    Circle()
                        .fill(entry.aggregateStatus.color)
                        .frame(width: 8, height: 8)
                    Text("Agents")
                        .font(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(.secondary)
                    Spacer()
                    UnreadBadge(count: entry.unreadMessageCount)
                        .font(.caption2)
                }

                if workingOrBlockedAgents.isEmpty {
                    Text("No active agents")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                        .frame(maxHeight: .infinity)
                } else {
                    ForEach(Array(workingOrBlockedAgents.prefix(4).enumerated()), id: \.offset) { _, agent in
                        AgentRow(agent: agent)
                    }
                }

                Spacer()
            }
            .frame(width: 112, alignment: .leading)

            Divider()

            // Right: Tasks in progress + recently completed
            VStack(alignment: .leading, spacing: 6) {
                Text("In progress")
                    .font(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(.secondary)

                if entry.tasksInProgress.isEmpty {
                    Text("Nothing in progress")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                } else {
                    ForEach(entry.tasksInProgress.prefix(2), id: \.id) { task in
                        CompactTaskRow(task: task)
                    }
                }

                ForEach(entry.recentlyCompleted.prefix(2), id: \.id) { task in
                    CompletedTaskRow(task: task)
                }

                Spacer()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .containerBackground(Color(.systemBackground), for: .widget)
    }
}

// MARK: - Large Widget

/// Everything: agents, tasks in progress, recently completed tasks.
private struct LargeWidgetView: View {
    let entry: AdjutantWidgetEntry

    var body: some View {
        if entry.isError {
            OfflineView(date: entry.date, compact: false)
        } else {
            normalContent
        }
    }

    /// As many rows as fit, because a widget cannot scroll.
    private var normalContent: some View {
        ViewThatFits(in: .vertical) {
            content(agents: 4, tasks: 4, completed: 3)
            content(agents: 4, tasks: 3, completed: 2)
            content(agents: 3, tasks: 3, completed: 2)
            content(agents: 3, tasks: 2, completed: 2)
            content(agents: 2, tasks: 2, completed: 1)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .containerBackground(Color(.systemBackground), for: .widget)
    }

    private func content(agents: Int, tasks: Int, completed: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            // Header
            HStack {
                HStack(spacing: 6) {
                    Circle()
                        .fill(entry.aggregateStatus.color)
                        .frame(width: 10, height: 10)
                    Text("Adjutant")
                        .font(.headline)
                        .fontWeight(.semibold)
                }

                Spacer()

                UnreadBadge(count: entry.unreadMessageCount)
                    .font(.caption)

                Text(entry.date, style: .time)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Divider()

            // Agents section
            VStack(alignment: .leading, spacing: 4) {
                Text("Agents")
                    .font(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(.secondary)

                if entry.agents.isEmpty {
                    Text("No active agents")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                } else {
                    ForEach(Array(entry.agents.prefix(agents).enumerated()), id: \.offset) { _, agent in
                        AgentRow(agent: agent)
                    }
                }
            }

            Divider()

            // Tasks in progress section
            VStack(alignment: .leading, spacing: 4) {
                Text("In progress")
                    .font(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(.secondary)

                if entry.tasksInProgress.isEmpty {
                    HStack {
                        Spacer()
                        VStack(spacing: 4) {
                            Image(systemName: "tray")
                                .font(.title2)
                                .foregroundStyle(.tertiary)
                            Text("Nothing in progress")
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                        }
                        Spacer()
                    }
                } else {
                    ForEach(entry.tasksInProgress.prefix(tasks), id: \.id) { task in
                        TaskRow(task: task)
                    }
                }
            }

            Divider()

            // Recently completed section
            VStack(alignment: .leading, spacing: 4) {
                Text("Recently completed")
                    .font(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(.secondary)

                if entry.recentlyCompleted.isEmpty {
                    Text("None in the last hour")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                } else {
                    ForEach(entry.recentlyCompleted.prefix(completed), id: \.id) { task in
                        CompletedTaskRow(task: task)
                    }
                }
            }
        }
    }
}

// MARK: - Shared Components

/// How many messages from agents are unread. Nothing when all are read.
private struct UnreadBadge: View {
    let count: Int

    var body: some View {
        if count > 0 {
            HStack(spacing: 2) {
                Image(systemName: "envelope.fill")
                Text(count > 99 ? "99+" : "\(count)")
                    .fontWeight(.semibold)
            }
            .foregroundStyle(.orange)
            .fixedSize()
        }
    }
}

/// A row showing an agent name with a status dot.
private struct AgentRow: View {
    let agent: AgentSummary

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(statusColor)
                .frame(width: 6, height: 6)
            Text(agent.name)
                .font(.caption)
                .lineLimit(1)
        }
    }

    private var statusColor: Color {
        switch agent.status {
        case "working": return .green
        case "blocked": return .red
        case "idle": return .yellow
        default: return .gray
        }
    }
}

/// Compact task row for medium widget: title + assignee.
private struct CompactTaskRow: View {
    let task: TaskSummary

    var body: some View {
        HStack(spacing: 4) {
            Circle()
                .fill(.blue)
                .frame(width: 6, height: 6)
            Text(task.title)
                .font(.caption2)
                .lineLimit(1)
            if let assignee = task.assignee {
                Text(TaskFormat.person(assignee))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
    }
}

/// Full task row for large widget.
private struct TaskRow: View {
    let task: TaskSummary

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(.blue)
                .frame(width: 8, height: 8)

            VStack(alignment: .leading, spacing: 1) {
                Text(task.title)
                    .font(.caption)
                    .lineLimit(1)

                HStack(spacing: 4) {
                    Text(task.id)
                        .font(.caption2)
                        .foregroundStyle(.tertiary)

                    if let assignee = task.assignee {
                        Text(TaskFormat.person(assignee))
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Spacer()
        }
        .padding(.vertical, 2)
    }
}

/// Completed task row showing checkmark.
private struct CompletedTaskRow: View {
    let task: TaskSummary

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "checkmark.circle.fill")
                .foregroundStyle(.green)
                .font(.caption2)
            Text(task.title)
                .font(.caption2)
                .lineLimit(1)
            if let assignee = task.assignee {
                Text(TaskFormat.person(assignee))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

// MARK: - Previews

#Preview("Small", as: .systemSmall) {
    AdjutantWidget()
} timeline: {
    AdjutantWidgetEntry.placeholder
}

#Preview("Medium", as: .systemMedium) {
    AdjutantWidget()
} timeline: {
    AdjutantWidgetEntry.placeholder
}

#Preview("Large", as: .systemLarge) {
    AdjutantWidget()
} timeline: {
    AdjutantWidgetEntry.placeholder
}
