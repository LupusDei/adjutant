import AdjutantKit

/// A single navigation action available from a timeline event context menu.
struct TimelineAction {
    let label: String
    let icon: String
    let route: AppRoute
    /// If true, this action should switch to the Chat tab with the agent pre-selected.
    let isChatNavigation: Bool

    init(label: String, icon: String, route: AppRoute, isChatNavigation: Bool = false) {
        self.label = label
        self.icon = icon
        self.route = route
        self.isChatNavigation = isChatNavigation
    }
}

/// Maps timeline events to navigation destinations for deep linking.
/// Used by context menus and tap actions on timeline rows to navigate
/// to the relevant detail view (agent, task, proposal, etc.).
struct TimelineNavigationResolver {

    /// Returns all available navigation actions for a timeline event.
    /// Multiple actions are possible — e.g., "View Agent" + "Open Chat" + "View Task".
    static func actions(for event: TimelineEvent) -> [TimelineAction] {
        var result: [TimelineAction] = []

        // Primary action based on event type
        switch event.eventType {
        case "message_sent":
            if !event.agentId.isEmpty {
                result.append(TimelineAction(
                    label: "Open Chat with \(formatName(event.agentId))",
                    icon: "bubble.left.fill",
                    route: .chat,
                    isChatNavigation: true
                ))
                result.append(TimelineAction(
                    label: "View Agent \(formatName(event.agentId))",
                    icon: "person.fill",
                    route: .agentDetailById(id: event.agentId)
                ))
            }

        case "status_change", "progress_report", "announcement":
            if !event.agentId.isEmpty {
                result.append(TimelineAction(
                    label: "View Agent \(formatName(event.agentId))",
                    icon: "person.fill",
                    route: .agentDetailById(id: event.agentId)
                ))
                result.append(TimelineAction(
                    label: "Open Chat with \(formatName(event.agentId))",
                    icon: "bubble.left.fill",
                    route: .chat,
                    isChatNavigation: true
                ))
            }

        case "task_created", "task_updated", "task_completed", "task_deleted":
            if let taskId = event.openableTaskId {
                result.append(viewTask(taskId))
            }
            if !event.agentId.isEmpty {
                result.append(TimelineAction(
                    label: "View Agent \(formatName(event.agentId))",
                    icon: "person.fill",
                    route: .agentDetailById(id: event.agentId)
                ))
            }

        case "proposal_completed":
            if let proposalId = event.detail?["proposalId"]?.stringValue, !proposalId.isEmpty {
                result.append(TimelineAction(
                    label: "View Proposal",
                    icon: "doc.text.fill",
                    route: .proposalDetail(id: proposalId)
                ))
            }

        case "coordinator_action":
            if let target = event.detail?["target"]?.stringValue, !target.isEmpty {
                result.append(TimelineAction(
                    label: "View Agent \(formatName(target))",
                    icon: "person.fill",
                    route: .agentDetailById(id: target)
                ))
                result.append(TimelineAction(
                    label: "Open Chat with \(formatName(target))",
                    icon: "bubble.left.fill",
                    route: .chat,
                    isChatNavigation: true
                ))
            }

        default:
            break
        }

        // Secondary: any event about a task gets a "View Task" option (if not already added)
        if let taskId = event.openableTaskId,
           !result.contains(where: { if case .taskDetail = $0.route { return true }; return false }) {
            result.append(viewTask(taskId))
        }

        return result
    }

    private static func viewTask(_ id: String) -> TimelineAction {
        TimelineAction(label: "View Task \(id)", icon: "checklist", route: .taskDetail(id: id))
    }

    private static func formatName(_ agentId: String) -> String {
        let components = agentId.split(separator: "/")
        return String(components.last ?? Substring(agentId)).uppercased()
    }
}
