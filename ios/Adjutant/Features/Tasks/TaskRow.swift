import SwiftUI
import AdjutantKit

/// One task: its mark completes or reopens it, the rest opens its details.
struct TaskRow: View {
    @Environment(\.crtTheme) private var theme

    let task: TaskItem
    /// Set when rows from several projects are mixed.
    var projectName: String?
    /// Off where the screen already says whose subtasks these are.
    var showsParent = true
    let onOpen: () -> Void
    let onStatusChange: (TaskItem.Status) -> Void

    private var isDone: Bool { task.status == .done }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            Button { onStatusChange(isDone ? .todo : .done) } label: {
                Text(task.status.mark)
                    .font(.system(size: 15, weight: .bold, design: .monospaced))
                    .foregroundStyle(isDone ? theme.textQuiet : theme.primary)
                    .padding(.leading, CRTTheme.Spacing.md)
                    .frame(width: 54, height: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(isDone ? "Reopen \(task.id)" : "Mark \(task.id) done")

            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                    Text(task.title)
                        .font(CRTTheme.Typography.font(size: 15, theme: theme))
                        .foregroundStyle(isDone ? theme.textQuiet : theme.textPrimary)
                    TaskFacts(task: task, projectName: projectName, showsParent: showsParent)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, CRTTheme.Spacing.sm)
                .padding(.trailing, CRTTheme.Spacing.md)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}

/// The small print under a title: id, priority, who has it, and so on.
struct TaskFacts: View {
    @Environment(\.crtTheme) private var theme

    let task: TaskItem
    var projectName: String?
    var showsParent = true

    var body: some View {
        if task.completedDate == nil {
            facts
        } else {
            Aging { facts }
        }
    }

    private var facts: some View {
        Text(line)
            .font(CRTTheme.Typography.font(size: 12, theme: theme))
            .foregroundStyle(theme.textQuiet)
    }

    private var line: AttributedString {
        var facts = [AttributedString(task.id)]
        if task.priority != .normal {
            var priority = AttributedString(task.priority.label)
            if task.priority == .high {
                priority.foregroundColor = theme.textHighPriority
                priority.font = CRTTheme.Typography.font(size: 12, weight: .bold, theme: theme)
            }
            facts.append(priority)
        }
        if let assignee = task.assignee { facts.append(unbroken(TaskFormat.person(assignee))) }
        if showsParent, let parentId = task.parentId { facts.append(unbroken("part of \(parentId)")) }
        if task.subtaskCount > 0 { facts.append(unbroken("\(task.subtaskDoneCount) of \(task.subtaskCount) done")) }
        if let projectName { facts.append(unbroken(projectName)) }
        if let completed = task.completedDate { facts.append(unbroken(TaskFormat.age(of: completed))) }

        return facts.dropFirst().reduce(into: facts[0]) { line, fact in
            line += AttributedString("   ")
            line += fact
        }
    }

    /// Keeps a fact in one piece when the line wraps.
    private func unbroken(_ text: String) -> AttributedString {
        AttributedString(text
            .replacingOccurrences(of: " ", with: "\u{00A0}")
            .replacingOccurrences(of: "-", with: "-\u{2060}"))
    }
}

/// Redraws its content every minute. "5 min ago" goes stale without anything else changing.
struct Aging<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        // The app has a `TimelineView` of its own.
        SwiftUI.TimelineView(.everyMinute) { _ in content() }
    }
}

extension CRTTheme.ColorTheme {
    /// For small text next to something bigger. `dim` is too faint for that on some themes.
    var textQuiet: Color { textPrimary.opacity(0.75) }

    var hairline: Color { textPrimary.opacity(0.2) }

    /// Amber, dark enough to read where the background is light.
    var textHighPriority: Color {
        preferredColorScheme == .dark ? CRTTheme.State.warning : Color(red: 0.6, green: 0.35, blue: 0)
    }
}

#Preview {
    let tasks = [
        TaskItem(
            id: "T-139", projectId: "p", title: "Fix the questions badge, which only updates after a reload",
            status: .inProgress, priority: .high, assignee: "raynor", createdAt: "", subtaskCount: 3, subtaskDoneCount: 1
        ),
        TaskItem(id: "T-140", projectId: "p", parentId: "T-139", title: "Write the release notes", createdAt: ""),
        TaskItem(id: "T-12", projectId: "p", title: "Move the app to tasks", status: .done, assignee: "user", createdAt: ""),
    ]
    VStack(spacing: 0) {
        ForEach(tasks) { TaskRow(task: $0, projectName: "adjutant", onOpen: {}, onStatusChange: { _ in }) }
    }
    .background(CRTTheme.ColorTheme.pipboy.background.screen)
}
