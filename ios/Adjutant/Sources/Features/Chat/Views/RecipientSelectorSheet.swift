import AdjutantKit
import SwiftUI

/// The connected agents to chat with, what each one is doing and how many open tasks it has.
struct RecipientSelectorSheet: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss

    let recipients: [CrewMember]
    let selectedRecipient: String
    let unreadCounts: [String: Int]
    let onSelect: (String) -> Void

    @State private var searchText = ""
    @State private var workload = TaskWorkload()

    private var filteredRecipients: [CrewMember] {
        guard !searchText.isEmpty else { return recipients }
        return recipients.filter { $0.name.localizedCaseInsensitiveContains(searchText) }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                CRTTextField("Search agents...", text: $searchText, icon: "magnifyingglass")
                    .padding(CRTTheme.Spacing.md)

                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(filteredRecipients) { agent in
                            row(for: agent)
                            if agent.id != filteredRecipients.last?.id {
                                Divider()
                                    .background(theme.dim.opacity(0.3))
                            }
                        }
                        if filteredRecipients.isEmpty {
                            CRTText(
                                recipients.isEmpty ? "No agent is connected." : "No agent has that name.",
                                glowIntensity: .none, color: theme.dim
                            )
                            .padding(CRTTheme.Spacing.xl)
                        }
                    }
                }
            }
            .background(theme.background.screen)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    CRTText("SELECT RECIPIENT", style: .subheader, glowIntensity: .subtle)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .foregroundColor(theme.primary)
                }
            }
        }
        .task {
            // Without an answer, the list just says less.
            if let openTasks = try? await AppState.shared.apiClient.listTasks() {
                workload = TaskWorkload(openTasks: openTasks)
            }
        }
    }

    private func row(for agent: CrewMember) -> some View {
        let isSelected = agent.id == selectedRecipient
        let openTaskCount = workload.openCount(for: agent.name)
        let unreadCount = unreadCounts[agent.id] ?? 0
        return Button {
            onSelect(agent.id)
        } label: {
            HStack {
                Image(systemName: "cpu")
                    .font(.system(size: 20))
                    .foregroundColor(isSelected ? theme.primary : theme.dim)
                    .frame(width: 32)
                    .overlay(alignment: .bottomTrailing) {
                        Circle()
                            .fill(agent.status.badge.color)
                            .frame(width: 8, height: 8)
                            .offset(x: 2, y: 2)
                    }

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: CRTTheme.Spacing.xs) {
                        CRTText(agent.name.uppercased(), style: .body, glowIntensity: isSelected ? .medium : .subtle)
                        CRTText(
                            agent.status.label,
                            style: .caption,
                            glowIntensity: .subtle,
                            color: agent.status.badge.color
                        )
                    }

                    // The agent's own words, or else the task it has started
                    if let words = agent.currentTask, !words.isEmpty {
                        Text(words)
                            .font(CRTTheme.Typography.font(size: 13, theme: theme))
                            .foregroundColor(theme.dim)
                            .lineLimit(2)
                    } else if let task = workload.currentTask(of: agent.name) {
                        Text("\(task.id) \(task.title)")
                            .font(CRTTheme.Typography.font(size: 13, theme: theme))
                            .foregroundColor(theme.dim)
                            .lineLimit(1)
                    }
                }

                Spacer()

                if openTaskCount > 0 {
                    Text("\(Image(systemName: "checklist")) \(openTaskCount)")
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .foregroundColor(theme.dim)
                        .padding(.horizontal, 4)
                        .padding(.vertical, 1)
                        .background(
                            RoundedRectangle(cornerRadius: 3)
                                .stroke(theme.dim.opacity(0.4), lineWidth: 1)
                        )
                        .accessibilityLabel("\(openTaskCount) open \(openTaskCount == 1 ? "task" : "tasks")")
                }

                if unreadCount > 0 {
                    Text("\(unreadCount)")
                        .font(.system(size: 12, weight: .bold, design: .monospaced))
                        .foregroundColor(theme.background.screen)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(theme.primary)
                        .clipShape(Capsule())
                        .accessibilityLabel("\(unreadCount) unread")
                }

                if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 20))
                        .foregroundColor(theme.primary)
                }
            }
            .padding(.horizontal, CRTTheme.Spacing.md)
            .padding(.vertical, CRTTheme.Spacing.sm)
            .background(isSelected ? theme.primary.opacity(0.1) : Color.clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
