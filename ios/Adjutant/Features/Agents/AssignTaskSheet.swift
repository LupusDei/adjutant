import SwiftUI
import AdjutantKit

/// Hands an agent one of the tasks nobody has yet.
struct AssignTaskSheet: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss
    @StateObject private var viewModel: AssignTaskViewModel

    let onAssigned: () -> Void

    init(agent: String, onAssigned: @escaping () -> Void) {
        _viewModel = StateObject(wrappedValue: AssignTaskViewModel(
            agent: agent,
            apiClient: AppState.shared.apiClient
        ))
        self.onAssigned = onAssigned
    }

    var body: some View {
        NavigationStack {
            List {
                if let error = viewModel.error {
                    InlineError(error)
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                }
                if viewModel.isLoading {
                    note("Loading tasks…")
                } else if viewModel.tasks.isEmpty && viewModel.error == nil {
                    note("Every open task already has someone. Add new ones on the Tasks tab.")
                }
                ForEach(viewModel.tasks) { task in
                    Button { assign(task) } label: { row(task) }
                        .listRowBackground(Color.clear)
                        .listRowSeparatorTint(theme.hairline)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(theme.background.screen)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    CRTText("Assign a task to \(viewModel.agent)", style: .subheader, glowIntensity: .subtle)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .tint(theme.accent)
                }
            }
        }
        .task { await viewModel.load() }
    }

    private func row(_ task: TaskItem) -> some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
            Text(task.title)
                .font(CRTTheme.Typography.font(size: 15, theme: theme))
                .foregroundStyle(theme.textPrimary)
            TaskFacts(task: task, projectName: viewModel.projectName(of: task))
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(CRTTheme.Typography.font(size: 14, theme: theme))
            .foregroundStyle(theme.textQuiet)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }

    private func assign(_ task: TaskItem) {
        Task {
            guard await viewModel.assign(task.id) else { return }
            onAssigned()
            dismiss()
        }
    }
}
