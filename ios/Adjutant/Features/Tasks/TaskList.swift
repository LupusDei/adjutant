import SwiftUI
import AdjutantKit

/// Tasks in three groups: what is moving, what waits, and what got done. Keeps itself up to
/// date while it is on screen.
struct TaskList: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator
    @ObservedObject var viewModel: TasksViewModel

    /// Shown when there are no tasks at all.
    let emptyText: String
    /// Whether tasks may be missing because of what you chose or searched for.
    var isFiltered = false
    /// Whether rows say which project they belong to.
    var showsProjects = false

    @State private var taskToDelete: TaskItem?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let problem = viewModel.changeError ?? viewModel.loadError {
                InlineError(problem)
                    .padding(.horizontal, CRTTheme.Spacing.md)
                    .padding(.vertical, CRTTheme.Spacing.xs)
            }
            List {
                if viewModel.isLoading {
                    note("Loading tasks…")
                } else if !viewModel.isEmpty {
                    ForEach(TaskItem.Status.displayOrder, id: \.self, content: section)
                } else if viewModel.loadError == nil {
                    note(isFiltered ? "No tasks match." : emptyText)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .pullToRefresh { await viewModel.load() }
            .scrolls(to: viewModel.lastAddedId)
        }
        .confirmsDeletion(of: $taskToDelete) { task in
            Task { await viewModel.delete(task.id) }
        }
        .task(id: viewModel.filter) { await viewModel.applyFilter() }
        .task {
            // Events announce most changes. This catches the ones missed while offline.
            while !Task.isCancelled {
                await viewModel.loadChoices()
                try? await Task.sleep(for: .seconds(60))
                if !Task.isCancelled { await viewModel.load() }
            }
        }
        .onReceive(DataSyncService.shared.tasksChanged) {
            Task { await viewModel.load() }
        }
    }

    // MARK: - Groups

    private func section(_ status: TaskItem.Status) -> some View {
        let tasks = viewModel.tasks(status)
        return Section {
            if tasks.isEmpty { note(emptyText(for: status)) }
            ForEach(tasks, content: row)
            if status == .done && viewModel.hasMoreDone {
                Button("Show older") { Task { await viewModel.showMoreDone() } }
                    .buttonStyle(.borderless)
                    .font(CRTTheme.Typography.font(size: 14, weight: .bold, theme: theme))
                    .foregroundStyle(theme.accent)
                    .frame(minHeight: 44)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
        } header: {
            header(status, count: "\(tasks.count)\(status == .done && viewModel.hasMoreDone ? "+" : "")")
        }
    }

    private func header(_ status: TaskItem.Status, count: String) -> some View {
        HStack(spacing: CRTTheme.Spacing.xs) {
            Text(status.label)
                .foregroundStyle(theme.textPrimary)
            Text(count)
                .foregroundStyle(theme.textQuiet)
        }
        .font(CRTTheme.Typography.font(size: 14, weight: .bold, theme: theme))
        .textCase(nil)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.xs)
        .background(theme.background.screen)
        .listRowInsets(EdgeInsets())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func emptyText(for status: TaskItem.Status) -> String {
        if isFiltered { return "No matches." }
        switch status {
        case .inProgress: return "Nothing in progress."
        case .todo: return "Nothing waiting."
        case .done: return "Nothing finished yet."
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(CRTTheme.Typography.font(size: 14, theme: theme))
            .foregroundStyle(theme.textQuiet)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }

    // MARK: - Rows

    private func row(_ task: TaskItem) -> some View {
        TaskRow(
            task: task,
            projectName: showsProjects ? viewModel.projects.first { $0.id == task.projectId }?.name : nil,
            onOpen: { coordinator.navigate(to: .taskDetail(id: task.id)) },
            onStatusChange: { change(task, to: $0) }
        )
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
        .listRowSeparatorTint(theme.hairline)
        .contextMenu {
            TaskMenu(
                task: task,
                agents: viewModel.agents,
                onChange: { changes in Task { await viewModel.change(task.id, changes) } },
                onDelete: { taskToDelete = task }
            )
        }
        .swipeActions(edge: .leading) {
            Button(task.status == .done ? "Reopen" : "Done") {
                change(task, to: task.status == .done ? .todo : .done)
            }
            .tint(theme.swipe)
        }
        .swipeActions(edge: .trailing) {
            if task.status != .done {
                Button(task.status == .todo ? "Start" : "Put back") {
                    change(task, to: task.status == .todo ? .inProgress : .todo)
                }
                .tint(theme.swipe)
            }
        }
    }

    private func change(_ task: TaskItem, to status: TaskItem.Status) {
        Task { await viewModel.change(task.id, TaskChanges(status: status)) }
    }
}

extension View {
    /// Brings the row with this id into view when the id changes. For lists and scroll views.
    func scrolls(to id: String?) -> some View { modifier(ScrollsToRow(id: id)) }
}

private struct ScrollsToRow: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let id: String?

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content.onChange(of: id) { _, id in
                guard let id else { return }
                withAnimation(reduceMotion ? nil : .default) { proxy.scrollTo(id, anchor: .center) }
            }
        }
    }
}

private extension CRTTheme.ColorTheme {
    /// Behind the white text of a swipe action.
    var swipe: Color { preferredColorScheme == .dark ? Color(white: 0.25) : Color(white: 0.35) }
}
