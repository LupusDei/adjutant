import SwiftUI
import AdjutantKit

/// A terminal prompt line: type a title, press Return, and the task exists.
struct TaskPrompt: View {
    @Environment(\.crtTheme) private var theme

    /// What the line is for. Doubles as the placeholder.
    let label: String
    @Binding var title: String
    var isFocused: FocusState<Bool>.Binding
    let isAdding: Bool
    let onAdd: () -> Void

    private var isEmpty: Bool { title.allSatisfy(\.isWhitespace) }

    var body: some View {
        // Lined up by the top, because an empty field that can wrap has no text baseline.
        HStack(alignment: .top, spacing: CRTTheme.Spacing.xs) {
            Text(">")
                .font(.system(size: 16, weight: .bold, design: .monospaced))
                .foregroundStyle(theme.primary)
                .padding(.vertical, CRTTheme.Spacing.sm)
                .accessibilityHidden(true)

            TextField(label, text: $title, prompt: Text(label).foregroundStyle(theme.textQuiet), axis: .vertical)
                .font(CRTTheme.Typography.font(size: 16, theme: theme))
                .foregroundStyle(theme.textPrimary)
                .tint(theme.accent)
                .lineLimit(1...5)
                .submitLabel(.done)
                .focused(isFocused)
                .padding(.vertical, CRTTheme.Spacing.sm)
                // Return on the on-screen keyboard arrives as a line break,
                .onChange(of: title) { old, new in
                    let edit = OneLineEdit(from: old, to: new)
                    if edit.text != new { title = edit.text }
                    if edit.pressedReturn { onAdd() }
                }
                // on a real one it submits, which also takes the focus away.
                .onSubmit {
                    onAdd()
                    isFocused.wrappedValue = true
                }

            if !isEmpty {
                Button("Add", action: onAdd)
                    .font(CRTTheme.Typography.font(size: 16, weight: .bold, theme: theme))
                    .foregroundStyle(theme.accent)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                    .buttonStyle(.plain)
                    .disabled(isAdding)
                    .opacity(isAdding ? 0.5 : 1)
            }
        }
    }
}

extension View {
    /// Makes this the bar at the bottom of a screen where you write something new.
    func composerBar() -> some View { modifier(ComposerBar()) }
}

private struct ComposerBar: ViewModifier {
    @Environment(\.crtTheme) private var theme

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, CRTTheme.Spacing.md)
            .padding(.vertical, CRTTheme.Spacing.xxs)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.background.panel)
            .overlay(alignment: .top) { theme.hairline.frame(height: 1) }
    }
}

/// The line at the bottom of the Tasks tab. While you write, it also asks where the task
/// goes, how urgent it is and who takes it.
struct TaskComposer: View {
    @ObservedObject var viewModel: TasksViewModel
    @FocusState private var isFocused: Bool

    private var project: Project? { viewModel.projects.first { $0.id == viewModel.filter.projectId } }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let error = viewModel.draftError {
                InlineError(error)
                    .padding(.top, CRTTheme.Spacing.xs)
            }
            TaskPrompt(
                label: project.map { "Add a task to \($0.name)" } ?? "Add a task",
                title: $viewModel.draft.title,
                isFocused: $isFocused,
                isAdding: viewModel.isAdding,
                onAdd: { Task { await viewModel.addDraft() } }
            )
            if isFocused || viewModel.draft.isReady {
                HStack(spacing: CRTTheme.Spacing.lg) {
                    if viewModel.filter.projectId == nil { projectChoice }
                    TaskChoice(label: "Priority", value: viewModel.draft.priority.label) {
                        PriorityPicker(selection: $viewModel.draft.priority)
                    }
                    TaskChoice(
                        label: "Assigned to",
                        value: AssigneePicker.label(for: viewModel.draft.assignee, emptyLabel: "Unassigned")
                    ) {
                        AssigneePicker(
                            selection: $viewModel.draft.assignee,
                            agents: viewModel.agents,
                            emptyLabel: "Unassigned"
                        )
                    }
                }
            }
        }
        .composerBar()
    }

    private var projectChoice: some View {
        let chosen = viewModel.projects.first { $0.id == viewModel.draft.projectId }
        return TaskChoice(label: "Project", value: chosen?.name ?? "Project") {
            Picker("Project", selection: $viewModel.draft.projectId) {
                ForEach(viewModel.projects) { Text($0.name).tag(String?.some($0.id)) }
            }
        }
    }
}
