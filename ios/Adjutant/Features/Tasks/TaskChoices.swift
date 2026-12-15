import SwiftUI
import AdjutantKit

/// The current value of a choice, as text. Tapping it opens the other options.
struct TaskChoice<Options: View>: View {
    @Environment(\.crtTheme) private var theme

    /// What is being chosen, for VoiceOver.
    let label: String
    let value: String
    @ViewBuilder let options: Options

    var body: some View {
        Menu {
            options
        } label: {
            HStack(spacing: CRTTheme.Spacing.xxs) {
                Text(value)
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(theme.textQuiet)
            }
            .font(CRTTheme.Typography.font(size: 14, theme: theme))
            .foregroundStyle(theme.textPrimary)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(label)
        .accessibilityValue(value)
    }
}

// MARK: - Options

/// You, the agents, or nobody.
struct AssigneePicker: View {
    @Binding var selection: String?
    let agents: [String]
    /// What the empty choice means here, such as "Unassigned" or "Anyone".
    let emptyLabel: String

    var body: some View {
        Picker("Assigned to", selection: $selection) {
            Text(emptyLabel).tag(String?.none)
            Text("You").tag(String?.some(TaskItem.you))
            ForEach(names, id: \.self) { Text($0).tag(String?.some($0)) }
        }
    }

    /// Someone who is offline right now still has to appear as the current choice.
    private var names: [String] {
        guard let selection, selection != TaskItem.you, !agents.contains(selection) else { return agents }
        return [selection] + agents
    }

    static func label(for assignee: String?, emptyLabel: String) -> String {
        guard let assignee else { return emptyLabel }
        return assignee == TaskItem.you ? "You" : assignee
    }
}

struct PriorityPicker: View {
    @Binding var selection: TaskItem.Priority

    var body: some View {
        Picker("Priority", selection: $selection) {
            ForEach([TaskItem.Priority.high, .normal, .low], id: \.self) { Text($0.label).tag($0) }
        }
    }
}

// MARK: - Everything at once

/// What you can do to a task without opening it.
struct TaskMenu: View {
    let task: TaskItem
    let agents: [String]
    let onChange: (TaskChanges) -> Void
    let onDelete: () -> Void

    var body: some View {
        Picker("Status", selection: Binding { task.status } set: { onChange(TaskChanges(status: $0)) }) {
            ForEach(TaskItem.Status.displayOrder, id: \.self) { Text($0.label).tag($0) }
        }
        AssigneePicker(
            selection: Binding { task.assignee } set: { onChange(TaskChanges(assignee: $0)) },
            agents: agents,
            emptyLabel: "Nobody"
        )
        .pickerStyle(.menu)
        PriorityPicker(selection: Binding { task.priority } set: { onChange(TaskChanges(priority: $0)) })
            .pickerStyle(.menu)
        Divider()
        Button("Delete", systemImage: "trash", role: .destructive, action: onDelete)
            .tint(.red)
    }
}

extension TaskChanges {
    init(assignee: String?) {
        self.init(assignment: assignee.map(Assignment.to) ?? .nobody)
    }
}

extension View {
    /// Asks before deleting a task. Set `task` to ask.
    func confirmsDeletion(of task: Binding<TaskItem?>, delete: @escaping (TaskItem) -> Void) -> some View {
        alert(
            task.wrappedValue.map(TaskFormat.deleteQuestion) ?? "",
            isPresented: Binding { task.wrappedValue != nil } set: { if !$0 { task.wrappedValue = nil } },
            presenting: task.wrappedValue
        ) { task in
            Button("Delete for good", role: .destructive) { delete(task) }
            Button("Keep it", role: .cancel) {}
        } message: { _ in
            Text("This can’t be undone.")
        }
    }
}
