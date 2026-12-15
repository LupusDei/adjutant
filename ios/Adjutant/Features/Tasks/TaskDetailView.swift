import SwiftUI
import AdjutantKit

/// One task in full, with its subtasks.
struct TaskDetailView: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator
    @StateObject private var viewModel: TaskDetailViewModel

    @State private var isEditing = false
    @State private var taskToDelete: TaskItem?
    @State private var subtaskTitle = ""
    @State private var subtaskError: String?
    @State private var isAddingSubtask = false
    @FocusState private var isSubtaskFocused: Bool

    init(taskId: String) {
        _viewModel = StateObject(wrappedValue: TaskDetailViewModel(
            taskId: taskId,
            apiClient: AppState.shared.apiClient
        ))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.lg) {
                if let problem = viewModel.changeError ?? viewModel.loadError {
                    InlineError(problem)
                }
                if let detail = viewModel.detail {
                    heading(detail)
                    fields(detail.task)
                    if !detail.subtasks.isEmpty { subtasks(detail) }
                    footer(detail.task)
                } else if viewModel.loadError == nil {
                    Text("Loading \(viewModel.taskId)…")
                        .font(CRTTheme.Typography.font(size: 14, theme: theme))
                        .foregroundStyle(theme.textQuiet)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(CRTTheme.Spacing.md)
        }
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await viewModel.load() }
        .scrolls(to: viewModel.lastAddedId)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            // A subtask has no subtasks of its own.
            if let task = viewModel.detail?.task, task.parentId == nil { subtaskComposer }
        }
        .background(theme.background.screen)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .enableSwipeBack()
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                CRTBackButton { coordinator.pop() }
            }
            ToolbarItem(placement: .principal) {
                CRTText(viewModel.taskId, style: .subheader, glowIntensity: .subtle)
            }
            ToolbarItem(placement: .navigationBarTrailing) {
                if viewModel.detail != nil {
                    Button("Edit") { isEditing = true }
                        .font(CRTTheme.Typography.font(size: 16, weight: .bold, theme: theme))
                        .foregroundStyle(theme.accent)
                }
            }
        }
        .sheet(isPresented: $isEditing) {
            if let task = viewModel.detail?.task {
                TaskEditor(task: task, onSave: viewModel.save)
            }
        }
        .confirmsDeletion(of: $taskToDelete) { _ in
            Task { if await viewModel.delete() { coordinator.pop() } }
        }
        .task { await viewModel.load() }
        .task { await viewModel.loadExtras() }
        .onReceive(DataSyncService.shared.tasksChanged) {
            Task { await viewModel.load() }
        }
    }

    // MARK: - Text

    private func heading(_ detail: TaskDetail) -> some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
            if let parent = detail.parent {
                Button { coordinator.navigate(to: .taskDetail(id: parent.id)) } label: {
                    Text("Part of \(parent.id) \(parent.title)")
                        .font(CRTTheme.Typography.font(size: 14, theme: theme))
                        .foregroundStyle(theme.accent)
                        .multilineTextAlignment(.leading)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
            }
            Text(detail.task.title)
                .font(CRTTheme.Typography.font(size: 20, weight: .bold, theme: theme))
                .foregroundStyle(theme.textPrimary)
                .textSelection(.enabled)
                .accessibilityAddTraits(.isHeader)
            if !detail.task.description.isEmpty {
                MarkdownTextView(detail.task.description, fontSize: 15)
                    .foregroundStyle(theme.textPrimary)
                    .textSelection(.enabled)
            }
        }
    }

    // MARK: - Fields

    private func fields(_ task: TaskItem) -> some View {
        VStack(spacing: 0) {
            StatusControl(status: task.status) { change(TaskChanges(status: $0)) }
                .padding(.bottom, CRTTheme.Spacing.xs)
            field("Assigned to") {
                TaskChoice(
                    label: "Assigned to",
                    value: AssigneePicker.label(for: task.assignee, emptyLabel: "Nobody")
                ) {
                    AssigneePicker(
                        selection: Binding { task.assignee } set: { change(TaskChanges(assignee: $0)) },
                        agents: viewModel.agents,
                        emptyLabel: "Nobody"
                    )
                }
            }
            field("Priority") {
                TaskChoice(label: "Priority", value: task.priority.label) {
                    PriorityPicker(selection: Binding { task.priority } set: { change(TaskChanges(priority: $0)) })
                }
            }
        }
    }

    private func field(_ label: String, @ViewBuilder choice: () -> some View) -> some View {
        HStack {
            Text(label)
                .font(CRTTheme.Typography.font(size: 14, theme: theme))
                .foregroundStyle(theme.textQuiet)
                .accessibilityHidden(true)
            Spacer()
            choice()
        }
        .overlay(alignment: .bottom) { theme.hairline.frame(height: 1) }
    }

    private func change(_ changes: TaskChanges, of id: String? = nil) {
        Task { await viewModel.change(changes, of: id) }
    }

    // MARK: - Subtasks

    private func subtasks(_ detail: TaskDetail) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: CRTTheme.Spacing.xs) {
                Text("Subtasks")
                    .foregroundStyle(theme.textPrimary)
                Text("\(detail.task.subtaskDoneCount) of \(detail.task.subtaskCount) done")
                    .foregroundStyle(theme.textQuiet)
            }
            .font(CRTTheme.Typography.font(size: 14, weight: .bold, theme: theme))
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            ForEach(detail.subtasks) { subtask in
                TaskRow(
                    task: subtask,
                    showsParent: false,
                    onOpen: { coordinator.navigate(to: .taskDetail(id: subtask.id)) },
                    onStatusChange: { change(TaskChanges(status: $0), of: subtask.id) }
                )
                .overlay(alignment: .bottom) {
                    theme.hairline.frame(height: 1).padding(.horizontal, CRTTheme.Spacing.md)
                }
            }
            // Rows bring their own margins, for lists that reach the edges of the screen.
            .padding(.horizontal, -CRTTheme.Spacing.md)
        }
    }

    private var subtaskComposer: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let subtaskError {
                InlineError(subtaskError)
                    .padding(.top, CRTTheme.Spacing.xs)
            }
            TaskPrompt(
                label: "Add a subtask",
                title: $subtaskTitle,
                isFocused: $isSubtaskFocused,
                isAdding: isAddingSubtask,
                onAdd: addSubtask
            )
        }
        .composerBar()
    }

    private func addSubtask() {
        let title = subtaskTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, !isAddingSubtask else { return }
        isAddingSubtask = true
        subtaskError = nil
        Task {
            do {
                try await viewModel.addSubtask(title)
                subtaskTitle = ""
            } catch {
                subtaskError = "The subtask was not added. \(TaskFormat.reason(for: error))"
            }
            isAddingSubtask = false
        }
    }

    // MARK: - Footer

    private func footer(_ task: TaskItem) -> some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
            Aging {
                Text(TaskFormat.history(of: task, project: viewModel.projectName, cost: viewModel.cost))
                    .foregroundStyle(theme.textQuiet)
            }
            Button("Delete") { taskToDelete = task }
                .buttonStyle(.plain)
                .foregroundStyle(CRTTheme.State.error)
                .frame(minHeight: 44)
        }
        .font(CRTTheme.Typography.font(size: 14, theme: theme))
    }
}

/// The three states side by side. The current one is shown in reverse, the way terminals
/// show a selection.
private struct StatusControl: View {
    @Environment(\.crtTheme) private var theme

    let status: TaskItem.Status
    let onChange: (TaskItem.Status) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(TaskItem.Status.displayOrder, id: \.self) { option in
                let isCurrent = option == status
                Button { if !isCurrent { onChange(option) } } label: {
                    Text(option.label)
                        .font(CRTTheme.Typography.font(size: 14, weight: isCurrent ? .bold : .regular, theme: theme))
                        .foregroundStyle(isCurrent ? theme.background.screen : theme.textPrimary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(isCurrent ? theme.primary : .clear)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isCurrent ? .isSelected : [])
            }
        }
        .overlay { Rectangle().strokeBorder(theme.hairline) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Status")
    }
}

/// Edits the title and description together. A failed save keeps what was typed.
private struct TaskEditor: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss

    let task: TaskItem
    let onSave: (_ title: String, _ description: String) async throws -> Void

    @State private var title: String
    @State private var description: String
    @State private var isSaving = false
    @State private var error: String?

    init(task: TaskItem, onSave: @escaping (_ title: String, _ description: String) async throws -> Void) {
        self.task = task
        self.onSave = onSave
        _title = State(initialValue: task.title)
        _description = State(initialValue: task.description)
    }

    private var hasChanges: Bool { title != task.title || description != task.description }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.md) {
                if let error { InlineError(error) }

                VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                    label("Title")
                    TextField("Title", text: $title, axis: .vertical)
                        .font(CRTTheme.Typography.font(size: 16, theme: theme))
                        .onChange(of: title) { old, new in
                            let edit = OneLineEdit(from: old, to: new)
                            if edit.text != new { title = edit.text }
                        }
                        .padding(CRTTheme.Spacing.xs)
                        .overlay { Rectangle().strokeBorder(theme.hairline) }
                }

                VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                    label("Description")
                    TextEditor(text: $description)
                        .font(CRTTheme.Typography.font(size: 15, theme: theme))
                        .scrollContentBackground(.hidden)
                        .padding(CRTTheme.Spacing.xxs)
                        .overlay { Rectangle().strokeBorder(theme.hairline) }
                        .accessibilityLabel("Description")
                }
            }
            .foregroundStyle(theme.textPrimary)
            .tint(theme.accent)
            .padding(CRTTheme.Spacing.md)
            .background(theme.background.screen)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    CRTText(task.id, style: .subheader, glowIntensity: .subtle)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save changes", action: save)
                        .disabled(isSaving || title.allSatisfy(\.isWhitespace))
                }
            }
        }
        // A stray swipe must not throw away what was typed.
        .interactiveDismissDisabled(hasChanges)
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .font(CRTTheme.Typography.font(size: 14, theme: theme))
            .foregroundStyle(theme.textQuiet)
            .accessibilityHidden(true)
    }

    private func save() {
        isSaving = true
        error = nil
        Task {
            do {
                try await onSave(title, description)
                dismiss()
            } catch {
                self.error = "The changes were not saved. \(TaskFormat.reason(for: error))"
                isSaving = false
            }
        }
    }
}
