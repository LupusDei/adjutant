//
//  AdjutantLiveActivity.swift
//  AdjutantWidgets
//
//  Live Activity widget for displaying Adjutant status on Lock Screen
//  and Dynamic Island.
//

import SwiftUI
import WidgetKit
import ActivityKit
import AdjutantKit

// MARK: - Live Activity Widget

/// Live Activity configuration for Adjutant status display.
struct AdjutantLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AdjutantActivityAttributes.self) { context in
            // Lock Screen / Banner view
            LockScreenView(context: context)
        } dynamicIsland: { context in
            DynamicIsland {
                // Expanded Dynamic Island regions. The padding keeps the two upper ones clear
                // of its round corners, which would cut them off.
                DynamicIslandExpandedRegion(.leading) {
                    ExpandedLeadingView(context: context)
                        .padding([.leading, .top], 8)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    ExpandedTrailingView(context: context)
                        .padding([.trailing, .top], 8)
                }

                DynamicIslandExpandedRegion(.bottom) {
                    ExpandedBottomView(context: context)
                }

                DynamicIslandExpandedRegion(.center) {
                    ExpandedCenterView(context: context)
                }
            } compactLeading: {
                CompactLeadingView(context: context)
            } compactTrailing: {
                CompactTrailingView(context: context)
            } minimal: {
                MinimalView(context: context)
            }
        }
    }
}

// MARK: - Aggregate Status Helper

/// Derives an aggregate status color from agent summaries.
private func aggregateStatusColor(for agents: [AgentSummary]) -> Color {
    if agents.isEmpty { return .yellow }
    if agents.contains(where: { $0.status == "blocked" }) { return .red }
    if agents.contains(where: { $0.status == "working" }) { return .green }
    return .yellow
}

// MARK: - Lock Screen View

/// Main Lock Screen presentation for the Live Activity.
/// Shows agents, the number of tasks in progress, unread messages, and recently completed tasks.
private struct LockScreenView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    private var agents: [AgentSummary] { context.state.activeAgents }

    var body: some View {
        HStack(spacing: 12) {
            // Left: Aggregate status + agent list
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(context.attributes.townName)
                        .font(.headline)
                        .fontWeight(.semibold)
                    if context.state.unreadMessageCount > 0 {
                        HStack(spacing: 2) {
                            Image(systemName: "envelope.fill")
                                .font(.caption2)
                            Text("\(context.state.unreadMessageCount)")
                                .font(.caption2)
                                .fontWeight(.semibold)
                        }
                        .foregroundStyle(.orange)
                    }
                }

                ForEach(Array(agents.enumerated()), id: \.offset) { _, agent in
                    HStack(spacing: 4) {
                        Circle()
                            .fill(agentStatusColor(agent.status))
                            .frame(width: 6, height: 6)
                        Text(agent.name)
                            .font(.caption)
                            .lineLimit(1)
                    }
                }
            }

            Spacer()

            // Right: Task count + recently completed
            VStack(alignment: .trailing, spacing: 4) {
                HStack(spacing: 4) {
                    Image(systemName: "circle.fill")
                        .foregroundStyle(.blue)
                        .font(.caption2)
                    Text("\(context.state.tasksInProgressCount)")
                        .fontWeight(.semibold)
                    Text("in progress")
                        .foregroundStyle(.secondary)
                }
                .font(.caption)

                ForEach(context.state.recentlyCompleted, id: \.id) { task in
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundStyle(.green)
                            .font(.caption2)
                        Text(task.title)
                            .font(.caption2)
                            .lineLimit(1)
                            .foregroundStyle(.secondary)
                    }
                }

                Spacer()

                Text(context.state.lastUpdated, style: .time)
                    .font(.caption2)
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
        }
        .padding()
        .activityBackgroundTint(aggregateStatusColor(for: agents).opacity(0.3))
    }
}

// MARK: - Dynamic Island Expanded Views

/// Leading region: aggregate status dot.
private struct ExpandedLeadingView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    var body: some View {
        HStack(spacing: 4) {
            Circle()
                .fill(aggregateStatusColor(for: context.state.activeAgents))
                .frame(width: 14, height: 14)
            if context.state.unreadMessageCount > 0 {
                HStack(spacing: 1) {
                    Image(systemName: "envelope.fill")
                        .font(.caption2)
                    Text("\(context.state.unreadMessageCount)")
                        .font(.caption2)
                        .fontWeight(.semibold)
                }
                .foregroundStyle(.orange)
            }
        }
    }
}

/// Trailing region: updated time.
private struct ExpandedTrailingView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    var body: some View {
        VStack(alignment: .trailing, spacing: 2) {
            Text(context.state.lastUpdated, style: .time)
                .font(.caption2)
                .monospacedDigit()
        }
    }
}

/// Center region: agent names with status.
private struct ExpandedCenterView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Array(context.state.activeAgents.enumerated()), id: \.offset) { _, agent in
                HStack(spacing: 3) {
                    Circle()
                        .fill(agentStatusColor(agent.status))
                        .frame(width: 5, height: 5)
                    Text(agent.name)
                        .font(.caption2)
                        .lineLimit(1)
                }
            }
        }
    }
}

/// Bottom region: titles of tasks in progress + recently completed.
private struct ExpandedBottomView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(context.state.tasksInProgress, id: \.id) { task in
                HStack(spacing: 4) {
                    Circle()
                        .fill(.blue)
                        .frame(width: 4, height: 4)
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

            if context.state.tasksInProgress.isEmpty {
                Text("Nothing in progress")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            // Show recently completed
            ForEach(context.state.recentlyCompleted.prefix(2), id: \.id) { task in
                HStack(spacing: 4) {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(.green)
                        .font(.caption2)
                    Text(task.title)
                        .font(.caption2)
                        .lineLimit(1)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

// MARK: - Dynamic Island Compact Views

/// Compact leading: active agent count + unread badge.
private struct CompactLeadingView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: "person.2.fill")
                .font(.caption2)
            Text("\(context.state.agentCount)")
                .font(.caption)
                .monospacedDigit()
        }
    }
}

/// Compact trailing: count of tasks in progress + unread indicator.
private struct CompactTrailingView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    var body: some View {
        HStack(spacing: 3) {
            if context.state.unreadMessageCount > 0 {
                Image(systemName: "envelope.fill")
                    .font(.caption2)
                    .foregroundStyle(.orange)
            }
            Image(systemName: "circle.fill")
                .font(.caption2)
                .foregroundStyle(.blue)
            Text("\(context.state.tasksInProgressCount)")
                .font(.caption)
                .monospacedDigit()
        }
    }
}

// MARK: - Dynamic Island Minimal View

/// Minimal view: aggregate status dot (green=working, yellow=idle, red=blocked).
private struct MinimalView: View {
    let context: ActivityViewContext<AdjutantActivityAttributes>

    var body: some View {
        Circle()
            .fill(aggregateStatusColor(for: context.state.activeAgents))
            .frame(width: 12, height: 12)
    }
}

// MARK: - Helper Functions

/// Returns the appropriate color for an agent status string.
private func agentStatusColor(_ status: String) -> Color {
    switch status {
    case "working": return .green
    case "blocked": return .red
    case "idle": return .yellow
    default: return .gray
    }
}

// MARK: - Previews

private let previewGlance = StatusGlance(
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
        TaskSummary(id: "T-7", title: "Update models", assignee: "slate"),
        TaskSummary(id: "T-4", title: "Fix login flow", assignee: "onyx")
    ]
)

private let emptyGlance = StatusGlance(agents: [], tasksInProgress: [], recentlyCompleted: [])

#Preview("Lock Screen", as: .content, using: AdjutantActivityAttributes(townName: "Adjutant")) {
    AdjutantLiveActivity()
} contentStates: {
    AdjutantActivityAttributes.ContentState(previewGlance, unreadMessageCount: 5)
    AdjutantActivityAttributes.ContentState(emptyGlance)
}

#Preview("Dynamic Island Expanded", as: .dynamicIsland(.expanded), using: AdjutantActivityAttributes(townName: "Adjutant")) {
    AdjutantLiveActivity()
} contentStates: {
    AdjutantActivityAttributes.ContentState(previewGlance, unreadMessageCount: 3)
}

#Preview("Dynamic Island Compact", as: .dynamicIsland(.compact), using: AdjutantActivityAttributes(townName: "Adjutant")) {
    AdjutantLiveActivity()
} contentStates: {
    AdjutantActivityAttributes.ContentState(previewGlance, unreadMessageCount: 2)
}

#Preview("Dynamic Island Minimal", as: .dynamicIsland(.minimal), using: AdjutantActivityAttributes(townName: "Adjutant")) {
    AdjutantLiveActivity()
} contentStates: {
    AdjutantActivityAttributes.ContentState(previewGlance)
}
