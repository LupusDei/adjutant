import SwiftUI
import AdjutantKit

/// The page of an agent: what it does, its persona and its tasks. From here, you can write to
/// the agent, give it a task, or end it if it runs in a terminal on the server's computer.
struct AgentDetailView: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var coordinator: AppCoordinator
    @StateObject private var viewModel: AgentDetailViewModel
    @StateObject private var tasksViewModel: TasksViewModel
    @State private var isAssigningTask = false

    init(member: CrewMember) {
        _viewModel = StateObject(wrappedValue: AgentDetailViewModel(member: member))
        _tasksViewModel = StateObject(wrappedValue: TasksViewModel(
            assignee: member.name,
            apiClient: { AppState.shared.apiClient }
        ))
    }

    var body: some View {
        VStack(spacing: 0) {
            // Agent info header
            agentHeader

            // Tab selector
            tabSelector

            if let error = viewModel.errorMessage {
                ErrorBanner(message: error, onDismiss: { viewModel.clearError() })
                    .padding(CRTTheme.Spacing.sm)
            }

            // Tab content
            tabContent
        }
        .background(theme.background.screen)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .enableSwipeBack()
        #endif
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                CRTBackButton {
                    coordinator.pop()
                }
            }

            ToolbarItem(placement: .principal) {
                CRTText(viewModel.member.name.uppercased(), style: .subheader, glowIntensity: .subtle)
            }
        }
        .onAppear { viewModel.onAppear() }
        .onDisappear { viewModel.onDisappear() }
        .onChange(of: viewModel.selectedTab) { _, tab in
            if tab == .persona, viewModel.persona == nil, !viewModel.isLoadingPersona {
                Task { await viewModel.loadPersona() }
            }
        }
        .onChange(of: viewModel.didTerminate) { _, didTerminate in
            if didTerminate {
                dismiss()
            }
        }
        .alert("TERMINATE \(viewModel.member.name.uppercased())?", isPresented: $viewModel.showTerminateConfirmation) {
            Button("CANCEL", role: .cancel) { }
            Button("TERMINATE", role: .destructive) {
                Task { await viewModel.terminateAgent() }
            }
        } message: {
            Text("This action cannot be undone. The agent session will be killed.")
        }
        .sheet(isPresented: $isAssigningTask) {
            AssignTaskSheet(agent: viewModel.member.name) {
                Task { await tasksViewModel.load() }
            }
        }
        .task { await tasksViewModel.load() }
    }

    // MARK: - Agent Header

    private var agentHeader: some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            // Status dot and name
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxxs) {
                HStack(spacing: CRTTheme.Spacing.xs) {
                    StatusDot(statusType, size: 12, pulse: shouldPulse)
                    CRTText(viewModel.member.name, style: .subheader, glowIntensity: .medium)
                }

                BadgeView(viewModel.member.type.rawValue.uppercased(), style: .tag)
            }

            Spacer()

            // Status badge
            BadgeView(viewModel.member.status.label, style: .status(statusType))
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
        .background(
            theme.background.panel
                .overlay(
                    Rectangle()
                        .frame(height: 1)
                        .foregroundColor(theme.dim.opacity(0.3)),
                    alignment: .bottom
                )
        )
    }

    // MARK: - Tab Selector

    private var tabSelector: some View {
        HStack(spacing: 0) {
            ForEach(AgentDetailViewModel.Tab.allCases) { tab in
                tabButton(tab)
            }
        }
        .background(theme.background.panel.opacity(0.5))
        .overlay(
            Rectangle()
                .frame(height: 1)
                .foregroundColor(theme.dim.opacity(0.3)),
            alignment: .bottom
        )
    }

    private func tabButton(_ tab: AgentDetailViewModel.Tab) -> some View {
        let isSelected = viewModel.selectedTab == tab

        return Button {
            withAnimation(.easeInOut(duration: 0.15)) {
                viewModel.selectedTab = tab
            }
        } label: {
            VStack(spacing: CRTTheme.Spacing.xxs) {
                HStack(spacing: CRTTheme.Spacing.xxs) {
                    CRTText(
                        tab.rawValue,
                        style: .caption,
                        glowIntensity: isSelected ? .medium : .subtle,
                        color: isSelected ? theme.primary : theme.dim
                    )

                    // Badge counts
                    if tab == .tasks && openTaskCount > 0 {
                        tabBadge(openTaskCount)
                    }
                }

                // Active indicator line
                Rectangle()
                    .fill(isSelected ? theme.primary : Color.clear)
                    .frame(height: 2)
                    .crtGlow(color: theme.primary, radius: isSelected ? 4 : 0, intensity: isSelected ? 0.4 : 0)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, CRTTheme.Spacing.xs)
        }
        .buttonStyle(.plain)
    }

    private func tabBadge(_ count: Int) -> some View {
        Text("\(count)")
            .font(.system(size: 9, weight: .bold, design: .monospaced))
            .foregroundColor(theme.background.screen)
            .padding(.horizontal, 4)
            .padding(.vertical, 1)
            .background(theme.dim)
            .clipShape(Capsule())
    }

    // MARK: - Tab Content

    @ViewBuilder
    private var tabContent: some View {
        switch viewModel.selectedTab {
        case .info:
            infoTabContent
        case .persona:
            personaTabContent
        case .tasks:
            tasksTabContent
        }
    }

    // MARK: - INFO Tab

    private var infoTabContent: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.md) {
                infoCard
                chatButton
                assignTaskButton
                if viewModel.member.canBeTerminated {
                    terminateButton
                }
            }
            .padding(CRTTheme.Spacing.md)
        }
    }

    private var infoCard: some View {
        CRTCard(header: "STATUS") {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                // Status with colored indicator
                HStack(spacing: CRTTheme.Spacing.sm) {
                    StatusDot(statusType, size: 14, pulse: shouldPulse)
                    CRTText(viewModel.member.status.label, style: .body, glowIntensity: .medium)
                        .foregroundColor(statusColor)

                    Spacer()

                    BadgeView(viewModel.member.type.rawValue.uppercased(), style: .tag)
                }

                Divider()
                    .background(theme.dim.opacity(0.3))

                VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
                    if let project = viewModel.member.project {
                        detailRow(label: "PROJECT", value: project)
                    }
                    if let task = viewModel.member.currentTask {
                        detailRow(label: "DOING", value: task)
                    }
                }
            }
        }
    }

    private var chatButton: some View {
        CRTButton("CHAT") {
            coordinator.pendingChatAgentId = viewModel.member.id
            coordinator.selectTab(.chat)
        }
        .frame(maxWidth: .infinity)
    }

    private var assignTaskButton: some View {
        CRTButton("ASSIGN A TASK", variant: .secondary) {
            isAssigningTask = true
        }
        .frame(maxWidth: .infinity)
    }

    private var terminateButton: some View {
        CRTButton("TERMINATE", variant: .danger, isLoading: viewModel.isTerminating) {
            viewModel.showTerminateConfirmation = true
        }
        .frame(maxWidth: .infinity)
        .disabled(viewModel.isTerminating)
    }

    // MARK: - PERSONA Tab

    private var personaTabContent: some View {
        Group {
            if viewModel.isLoadingPersona {
                VStack(spacing: CRTTheme.Spacing.md) {
                    Spacer()
                    LoadingIndicator(size: .medium)
                    CRTText("LOADING PERSONA...", style: .caption, color: theme.dim)
                    Spacer()
                }
                .frame(maxWidth: .infinity)
            } else if let persona = viewModel.persona {
                ScrollView {
                    VStack(alignment: .leading, spacing: CRTTheme.Spacing.lg) {
                        // Radar chart
                        HStack {
                            Spacer()
                            TraitRadarChart(traits: persona.traits, size: 120)
                            Spacer()
                        }
                        .padding(.top, CRTTheme.Spacing.sm)

                        // Description
                        if !persona.description.isEmpty {
                            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
                                CRTText("IDENTITY", style: .caption, glowIntensity: .subtle, color: theme.dim)
                                CRTText(persona.description, style: .body, color: theme.primary.opacity(0.8))
                            }
                            .padding(CRTTheme.Spacing.sm)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(
                                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                                    .fill(theme.dim.opacity(0.05))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                                    .stroke(theme.dim.opacity(0.15), lineWidth: 1)
                            )
                        }

                        // Trait breakdown by category
                        ForEach(TraitCategory.allCases) { category in
                            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                                CRTText(category.rawValue, style: .caption, glowIntensity: .subtle, color: theme.dim)

                                ForEach(category.traits, id: \.self) { trait in
                                    let value = persona.traits.value(for: trait)
                                    let info = traitDisplayInfo[trait]
                                    let fraction = Double(value) / Double(TraitValues.traitMax)
                                    let barColor = value >= 15 ? theme.primary : value >= 8 ? theme.primary.opacity(0.7) : value >= 1 ? theme.dim : theme.dim.opacity(0.3)

                                    HStack(spacing: CRTTheme.Spacing.sm) {
                                        CRTText(
                                            info?.label ?? trait.snakeCaseValue.uppercased(),
                                            style: .caption,
                                            color: theme.dim
                                        )
                                        .frame(width: 110, alignment: .trailing)

                                        GeometryReader { geo in
                                            ZStack(alignment: .leading) {
                                                RoundedRectangle(cornerRadius: 2)
                                                    .fill(theme.dim.opacity(0.1))
                                                RoundedRectangle(cornerRadius: 2)
                                                    .fill(barColor)
                                                    .frame(width: max(0, geo.size.width * fraction))
                                                    .shadow(color: barColor.opacity(0.5), radius: 3)
                                            }
                                        }
                                        .frame(height: 10)

                                        CRTText(
                                            "\(value)",
                                            style: .caption,
                                            glowIntensity: value >= 15 ? .medium : .subtle,
                                            color: barColor
                                        )
                                        .frame(width: 24, alignment: .trailing)
                                    }
                                    .frame(height: 18)
                                }
                            }
                        }

                        // Budget summary
                        HStack {
                            Spacer()
                            CRTText(
                                "TOTAL: \(persona.traits.totalPoints)/\(TraitValues.pointBudget)",
                                style: .caption,
                                glowIntensity: .subtle,
                                color: theme.dim
                            )
                        }

                        // Prompt preview
                        if let promptText = viewModel.personaPromptText {
                            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
                                CRTText("GENERATED PROMPT", style: .caption, glowIntensity: .subtle, color: theme.dim)
                                CRTText(promptText, style: .mono, color: theme.primary.opacity(0.6))
                            }
                            .padding(CRTTheme.Spacing.sm)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(
                                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                                    .fill(theme.dim.opacity(0.03))
                            )
                        }
                    }
                    .padding(.horizontal, CRTTheme.Spacing.md)
                    .padding(.vertical, CRTTheme.Spacing.md)
                }
            } else {
                VStack(spacing: CRTTheme.Spacing.md) {
                    Spacer()
                    Image(systemName: "person.crop.circle.badge.questionmark")
                        .font(.system(size: 40))
                        .foregroundColor(theme.dim)
                    CRTText("NO PERSONA", style: .body, color: theme.dim)
                    CRTText("This agent has not defined a persona yet", style: .caption, color: theme.dim.opacity(0.6))
                    Spacer()
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    // MARK: - TASKS Tab

    private var openTaskCount: Int {
        tasksViewModel.tasks(.inProgress).count + tasksViewModel.tasks(.todo).count
    }

    private var tasksTabContent: some View {
        VStack(spacing: 0) {
            TaskList(
                viewModel: tasksViewModel,
                emptyText: "\(viewModel.member.name) has no tasks.",
                showsProjects: true
            )
            assignTaskButton
                .padding(CRTTheme.Spacing.md)
        }
    }

    // MARK: - Helpers

    private var statusType: BadgeView.Style.StatusType {
        viewModel.member.status.badge
    }

    private var shouldPulse: Bool {
        viewModel.member.status == .working || viewModel.member.status == .stuck
    }

    private var statusColor: Color {
        statusType.color
    }

    private func detailRow(label: String, value: String) -> some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            CRTText(label + ":", style: .caption, glowIntensity: .subtle, color: theme.dim)
                .frame(width: 70, alignment: .leading)
            CRTText(value, style: .body, glowIntensity: .subtle)
                .lineLimit(2)
        }
    }
}

// MARK: - Preview

#Preview("AgentDetailView - Working Agent") {
    NavigationStack {
        AgentDetailView(
            member: CrewMember(
                id: "agent-abc",
                name: "agent-abc",
                type: .agent,
                status: .working,
                project: "corner-shop",
                currentTask: "Implementing the export"
            )
        )
    }
    .environmentObject(AppCoordinator())
}

#Preview("AgentDetailView - In a terminal") {
    NavigationStack {
        AgentDetailView(
            member: CrewMember(
                id: "toast",
                name: "toast",
                type: .agent,
                status: .working,
                currentTask: "Building iOS features",
                sessionId: "session-abc123",
                injectable: true
            )
        )
    }
    .environmentObject(AppCoordinator())
}

#Preview("AgentDetailView - Offline") {
    NavigationStack {
        AgentDetailView(
            member: CrewMember(
                id: "witness",
                name: "Witness",
                type: .agent,
                status: .offline
            )
        )
    }
    .environmentObject(AppCoordinator())
}
