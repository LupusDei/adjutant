import SwiftUI
import AdjutantKit

/// The Tasks tab: what is being worked on, what is waiting, and what got done.
struct TasksView: View {
    @Environment(\.crtTheme) private var theme
    @ObservedObject var viewModel: TasksViewModel

    private var projectName: String? {
        viewModel.projects.first { $0.id == viewModel.filter.projectId }?.name
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                CRTText("Tasks", style: .header)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                projectChoice
            }
            .padding(.horizontal, CRTTheme.Spacing.md)

            filters

            TaskList(
                viewModel: viewModel,
                emptyText: "No tasks\(projectName.map { " in \($0)" } ?? "") yet. Add one below.",
                isFiltered: viewModel.filter.isActive,
                showsProjects: viewModel.filter.projectId == nil
            )

            TaskComposer(viewModel: viewModel)
        }
        .background(theme.background.screen)
    }

    private var projectChoice: some View {
        TaskChoice(label: "Project", value: projectName ?? "All projects") {
            Picker("Project", selection: $viewModel.filter.projectId) {
                Text("All projects").tag(String?.none)
                ForEach(viewModel.projects) { Text($0.name).tag(String?.some($0.id)) }
            }
        }
    }

    private var filters: some View {
        HStack(spacing: CRTTheme.Spacing.xs) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(theme.textQuiet)
                .accessibilityHidden(true)
            TextField(
                "Search tasks",
                text: $viewModel.filter.search,
                prompt: Text("Search tasks").foregroundStyle(theme.textQuiet)
            )
            .foregroundStyle(theme.textPrimary)
            .tint(theme.accent)
            .submitLabel(.search)
            .autocorrectionDisabled()
            if !viewModel.filter.search.isEmpty {
                Button { viewModel.filter.search = "" } label: {
                    Image(systemName: "xmark")
                        .foregroundStyle(theme.textQuiet)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Clear search")
            }
            TaskChoice(
                label: "Show tasks for",
                value: AssigneePicker.label(for: viewModel.filter.assignee, emptyLabel: "Anyone")
            ) {
                AssigneePicker(selection: $viewModel.filter.assignee, agents: viewModel.agents, emptyLabel: "Anyone")
            }
        }
        .font(CRTTheme.Typography.font(size: 14, theme: theme))
        .padding(.horizontal, CRTTheme.Spacing.md)
        .overlay(alignment: .bottom) { theme.hairline.frame(height: 1) }
    }
}
