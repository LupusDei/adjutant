import SwiftUI
import AdjutantKit

/// Main agent list view showing all agents organized hierarchically.
/// Features search, project filtering, and navigation to detail views.
struct AgentListView: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator
    @StateObject private var viewModel: AgentListViewModel
    @State private var showingSpawnSheet = false
    @State private var agentToTerminate: CrewMember?
    @State private var showTerminateConfirmation = false
    @State private var showingPersonaEditor = false
    @State private var personaToDeploy: Persona?
    @State private var selectedPersona: Persona?

    /// Callback when an agent is selected
    var onSelectMember: ((CrewMember) -> Void)?

    init(apiClient: APIClient, onSelectMember: ((CrewMember) -> Void)? = nil) {
        _viewModel = StateObject(wrappedValue: AgentListViewModel(apiClient: apiClient))
        self.onSelectMember = onSelectMember
    }

    var body: some View {
        VStack(spacing: 0) {
            // Header
            headerView

            // Workload summary
            if !viewModel.allCrewMembers.isEmpty {
                workloadSummary
            }

            // Filter bar
            filterBar

            // Persona roster
            PersonaRosterSection(
                personas: viewModel.personas,
                onBuildPersona: { showingPersonaEditor = true },
                onDeploy: { persona in personaToDeploy = persona },
                onSelectPersona: { persona in selectedPersona = persona }
            )
            .padding(.bottom, CRTTheme.Spacing.xs)

            // Content
            contentView
        }
        .background(theme.background.screen)
        .onAppear {
            viewModel.onAppear()
        }
        .onDisappear {
            viewModel.onDisappear()
        }
        .sheet(isPresented: $showingSpawnSheet) {
            SpawnAgentSheet {
                Task { await viewModel.refresh() }
            }
        }
        .sheet(isPresented: $showingPersonaEditor) {
            PersonaEditorView(
                onSaved: {
                    Task { await viewModel.fetchPersonas() }
                }
            )
        }
        .sheet(item: $personaToDeploy) { persona in
            DeployPersonaSheet(persona: persona) {
                Task { await viewModel.refresh() }
            }
        }
        .sheet(item: $selectedPersona) { persona in
            PersonaDetailView(persona: persona, onDeleted: {
                Task { await viewModel.fetchPersonas() }
            })
        }
    }

    // MARK: - Subviews

    private var headerView: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                CRTText("AGENTS", style: .subheader, glowIntensity: .medium)
                CRTText("\(viewModel.displayedCount) AGENTS", style: .caption, glowIntensity: .subtle, color: theme.dim)
            }

            Spacer()

            // Spawn button
            Button {
                showingSpawnSheet = true
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "plus.circle.fill")
                        .font(.system(size: 20, weight: .semibold))
                    Text("SPAWN")
                        .font(CRTTheme.Typography.font(size: 12, weight: .bold))
                        .tracking(CRTTheme.Typography.letterSpacing)
                }
                .foregroundColor(theme.primary)
                .padding(.horizontal, CRTTheme.Spacing.sm)
                .padding(.vertical, CRTTheme.Spacing.xs)
                .background(
                    RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                        .fill(theme.primary.opacity(0.12))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                        .stroke(theme.primary.opacity(0.4), lineWidth: 1)
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Spawn agent")

            // Refresh button
            Button {
                Task { await viewModel.refresh() }
            } label: {
                if viewModel.isLoading {
                    LoadingIndicator(size: .small)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundColor(theme.primary)
                }
            }
            .disabled(viewModel.isLoading)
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

    // MARK: - Workload Summary

    private var workloadSummary: some View {
        HStack(spacing: CRTTheme.Spacing.md) {
            // Working
            workloadStatWithDot(
                value: "\(viewModel.statusCounts[.working] ?? 0)",
                label: "ACTIVE",
                dotColor: CRTTheme.State.success
            )

            // Idle
            workloadStatWithDot(
                value: "\(viewModel.statusCounts[.idle] ?? 0)",
                label: "IDLE",
                dotColor: CRTTheme.State.info
            )

            workloadStatWithDot(
                value: "\(viewModel.statusCounts[.blocked] ?? 0)",
                label: "BLOCKED",
                dotColor: CRTTheme.State.warning
            )

            // Offline
            workloadStatWithDot(
                value: "\(viewModel.statusCounts[.offline] ?? 0)",
                label: "OFF",
                dotColor: CRTTheme.State.offline
            )

            Divider()
                .frame(height: 20)
                .background(theme.dim.opacity(0.3))

            workloadStat(
                value: "\(viewModel.workload.inProgressCount)",
                label: "TASKS IN PROGRESS",
                icon: "checklist"
            )
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.xs)
        .background(
            theme.background.panel.opacity(0.3)
                .overlay(
                    Rectangle()
                        .frame(height: 1)
                        .foregroundColor(theme.dim.opacity(0.15)),
                    alignment: .bottom
                )
        )
    }

    private func workloadStat(value: String, label: String, icon: String? = nil) -> some View {
        VStack(spacing: 1) {
            HStack(spacing: 3) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 8))
                        .foregroundColor(theme.dim)
                }
                Text(value)
                    .font(CRTTheme.Typography.font(size: 14, weight: .bold))
                    .foregroundColor(theme.primary)
            }
            Text(label)
                .font(CRTTheme.Typography.font(size: 8, weight: .medium))
                .tracking(CRTTheme.Typography.letterSpacing)
                .foregroundColor(theme.dim)
        }
    }

    private func workloadStatWithDot(value: String, label: String, dotColor: Color) -> some View {
        VStack(spacing: 1) {
            HStack(spacing: 3) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 5, height: 5)
                Text(value)
                    .font(CRTTheme.Typography.font(size: 14, weight: .bold))
                    .foregroundColor(theme.primary)
            }
            Text(label)
                .font(CRTTheme.Typography.font(size: 8, weight: .medium))
                .tracking(CRTTheme.Typography.letterSpacing)
                .foregroundColor(theme.dim)
        }
    }

    private var filterBar: some View {
        VStack(spacing: CRTTheme.Spacing.xs) {
            // Search field
            HStack(spacing: CRTTheme.Spacing.xs) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 14))
                    .foregroundColor(theme.dim)

                TextField("", text: $viewModel.searchText)
                    .textFieldStyle(.plain)
                    .font(CRTTheme.Typography.font(size: 14))
                    .foregroundColor(theme.primary)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                    .disableAutocorrection(true)
                    .placeholder(when: viewModel.searchText.isEmpty) {
                        Text("Search by name...")
                            .font(CRTTheme.Typography.font(size: 14))
                            .foregroundColor(theme.dim.opacity(0.5))
                    }

                if !viewModel.searchText.isEmpty {
                    Button {
                        viewModel.searchText = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 14))
                            .foregroundColor(theme.dim)
                    }
                }
            }
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .padding(.vertical, CRTTheme.Spacing.xs)
            .background(theme.background.elevated)
            .cornerRadius(CRTTheme.CornerRadius.sm)
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(theme.primary.opacity(0.3), lineWidth: 1)
            )

            // Status filter chips
            statusFilterBar

            // Clear filters button
            if viewModel.hasActiveFilters {
                HStack {
                    Spacer()

                    Button {
                        viewModel.clearFilters()
                    } label: {
                        CRTText("CLEAR", style: .caption, glowIntensity: .subtle, color: theme.dim)
                    }
                }
            }
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
        .background(theme.background.panel.opacity(0.5))
    }

    // MARK: - Status Filter Bar

    private var statusFilterBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: CRTTheme.Spacing.xs) {
                // ALL chip
                statusFilterChip(label: "ALL", count: viewModel.allCrewMembers.count, isSelected: viewModel.selectedStatus == nil) {
                    viewModel.selectedStatus = nil
                }

                // Per-status chips
                ForEach(statusFilterOptions, id: \.status) { option in
                    statusFilterChip(
                        label: option.label,
                        count: viewModel.statusCounts[option.status] ?? 0,
                        isSelected: viewModel.selectedStatus == option.status,
                        dotColor: option.color
                    ) {
                        if viewModel.selectedStatus == option.status {
                            viewModel.selectedStatus = nil
                        } else {
                            viewModel.selectedStatus = option.status
                        }
                    }
                }
            }
            .padding(.vertical, 2)
        }
    }

    /// Status filter options with display metadata
    private var statusFilterOptions: [(status: CrewMemberStatus, label: String, color: Color)] {
        [
            (.working, "WORKING", CRTTheme.State.success),
            (.idle, "IDLE", CRTTheme.State.info),
            (.blocked, "BLOCKED", CRTTheme.State.warning),
            (.offline, "OFFLINE", CRTTheme.State.offline),
        ]
    }

    private func statusFilterChip(
        label: String,
        count: Int,
        isSelected: Bool,
        dotColor: Color? = nil,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: CRTTheme.Spacing.xxs) {
                if let dotColor {
                    Circle()
                        .fill(dotColor)
                        .frame(width: 6, height: 6)
                }

                Text(label)
                    .font(CRTTheme.Typography.font(size: 10, weight: isSelected ? .bold : .medium))
                    .tracking(CRTTheme.Typography.letterSpacing)

                Text("\(count)")
                    .font(CRTTheme.Typography.font(size: 10, weight: .medium))
                    .opacity(0.7)
            }
            .foregroundColor(isSelected ? theme.primary : theme.dim)
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .padding(.vertical, CRTTheme.Spacing.xxs)
            .background(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .fill(isSelected ? theme.primary.opacity(0.15) : Color.clear)
            )
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(
                        isSelected ? theme.primary.opacity(0.6) : theme.dim.opacity(0.2),
                        lineWidth: 1
                    )
            )
            .crtGlow(color: theme.primary, radius: isSelected ? 3 : 0, intensity: isSelected ? 0.3 : 0)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var contentView: some View {
        if !viewModel.groupedCrewMembers.isEmpty {
            agentList
        } else if viewModel.hasLoaded {
            emptyView
        } else if viewModel.errorMessage != nil {
            errorBanner
                .padding(CRTTheme.Spacing.md)
                .frame(maxHeight: .infinity, alignment: .top)
        } else {
            loadingView
        }
    }

    @ViewBuilder
    private var errorBanner: some View {
        if let error = viewModel.errorMessage {
            ErrorBanner(
                message: error,
                onRetry: { Task { await viewModel.refresh() } },
                onDismiss: viewModel.hasLoaded ? { viewModel.clearError() } : nil
            )
        }
    }

    private var loadingView: some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            LoadingIndicator(size: .large)
            CRTText("LOADING AGENTS...", style: .caption, glowIntensity: .subtle, color: theme.dim)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var emptyView: some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            Image(systemName: "person.3")
                .font(.system(size: 48))
                .foregroundColor(theme.dim)

            if viewModel.hasActiveFilters {
                CRTText("NO MATCHING AGENTS", style: .subheader, glowIntensity: .subtle, color: theme.dim)
                CRTText("Try adjusting your search or filters.",
                        style: .body, glowIntensity: .none, color: theme.dim.opacity(0.6))

                Button {
                    viewModel.clearFilters()
                } label: {
                    CRTText("CLEAR FILTERS", style: .caption, glowIntensity: .medium)
                        .padding(.horizontal, CRTTheme.Spacing.md)
                        .padding(.vertical, CRTTheme.Spacing.sm)
                        .background(theme.primary.opacity(0.15))
                        .cornerRadius(CRTTheme.CornerRadius.sm)
                        .overlay(
                            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                                .stroke(theme.primary.opacity(0.5), lineWidth: 1)
                        )
                }
                .padding(.top, CRTTheme.Spacing.sm)
            } else {
                CRTText("NO AGENTS FOUND", style: .subheader, glowIntensity: .subtle, color: theme.dim)
                CRTText(
                    "Agents appear here when they connect to Adjutant.",
                    style: .body, glowIntensity: .none, color: theme.dim.opacity(0.6)
                )
            }
        }
        .padding(CRTTheme.Spacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var agentList: some View {
        List {
            errorBanner
                .listRowBackground(theme.background.screen)
                .listRowSeparator(.hidden)

            ForEach(viewModel.groupedCrewMembers) { group in
                Section {
                    ForEach(group.members) { member in
                        AgentRowView(
                            member: member,
                            currentTaskId: viewModel.workload.currentTask(of: member.name)?.id,
                            openTaskCount: viewModel.workload.openCount(for: member.name)
                        ) {
                            onSelectMember?(member)
                        }
                        .listRowBackground(theme.background.screen)
                        .listRowSeparator(.hidden)
                        .listRowInsets(EdgeInsets(
                            top: CRTTheme.Spacing.xs,
                            leading: CRTTheme.Spacing.md,
                            bottom: CRTTheme.Spacing.xs,
                            trailing: CRTTheme.Spacing.md
                        ))
                        .onLongPressGesture {
                            coordinator.pendingChatAgentId = member.name
                            coordinator.selectTab(.chat)
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            Button {
                                coordinator.pendingChatAgentId = member.id
                                coordinator.selectTab(.chat)
                            } label: {
                                Label("Chat", systemImage: "bubble.left.fill")
                            }
                            .tint(CRTTheme.State.info)
                        }
                        .swipeActions(edge: .leading, allowsFullSwipe: false) {
                            if member.canBeTerminated {
                                Button(role: .destructive) {
                                    agentToTerminate = member
                                    showTerminateConfirmation = true
                                } label: {
                                    Label("Terminate", systemImage: "xmark.circle")
                                }
                                .tint(CRTTheme.State.error)
                            }
                        }
                    }
                } header: {
                    sectionHeader(for: group)
                }
            }

            // Callsign roster toggles (collapsed by default)
            Section {
                CallsignRosterSection()
                    .listRowBackground(theme.background.screen)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets())
            }
        }
        .listStyle(.plain)
        .scrollDismissesKeyboard(.interactively)
        .scrollContentBackground(.hidden)
        .background(theme.background.screen)
        .pullToRefresh {
            await viewModel.refresh()
        }
        .alert(
            "TERMINATE \(agentToTerminate?.name.uppercased() ?? "")?",
            isPresented: $showTerminateConfirmation
        ) {
            Button("Cancel", role: .cancel) {
                agentToTerminate = nil
            }
            Button("TERMINATE", role: .destructive) {
                if let agent = agentToTerminate {
                    agentToTerminate = nil
                    Task {
                        await viewModel.terminateAgent(agent)
                    }
                }
            }
        } message: {
            Text("This will kill the agent's session. This action cannot be undone.")
        }
    }

    private func sectionHeader(for group: AgentListViewModel.AgentTypeGroup) -> some View {
        HStack {
            CRTText(group.displayName, style: .caption, glowIntensity: .subtle, color: theme.dim)

            Rectangle()
                .fill(theme.dim.opacity(0.3))
                .frame(height: 1)

            CRTText("\(group.members.count)", style: .caption, glowIntensity: .subtle, color: theme.dim)
        }
        .padding(.vertical, CRTTheme.Spacing.xxs)
        .padding(.horizontal, CRTTheme.Spacing.xxs)
        .background(theme.background.screen)
    }

}

// MARK: - Placeholder Modifier

extension View {
    func placeholder<Content: View>(
        when shouldShow: Bool,
        alignment: Alignment = .leading,
        @ViewBuilder placeholder: () -> Content
    ) -> some View {
        ZStack(alignment: alignment) {
            placeholder().opacity(shouldShow ? 1 : 0)
            self
        }
    }
}

// MARK: - Preview

#Preview("AgentListView") {
    let config = APIClientConfiguration(baseURL: URL(string: "http://localhost:3000")!)
    let apiClient = APIClient(configuration: config)

    return AgentListView(apiClient: apiClient) { member in
        print("Selected: \(member.name)")
    }
}

#Preview("AgentListView Blue Theme") {
    let config = APIClientConfiguration(baseURL: URL(string: "http://localhost:3000")!)
    let apiClient = APIClient(configuration: config)

    return AgentListView(apiClient: apiClient)
        .crtTheme(.starcraft)
}
