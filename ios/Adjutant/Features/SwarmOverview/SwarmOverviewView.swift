import SwiftUI
import AdjutantKit

/// Swarm Overview page — the agents, what happened lately, unread messages and spending.
struct SwarmOverviewView: View {
    @StateObject private var viewModel = SwarmOverviewViewModel()
    @EnvironmentObject private var coordinator: AppCoordinator
    @Environment(\.crtTheme) private var theme
    @State private var skeletonPulse = false
    /// Tracks whether a long-press gesture fired, to suppress the button's tap action on release.
    @State private var longPressTriggered = false
    /// Overview segmented control (adj-208.3.4) — default Summary; Mission Control is opt-in.
    @State private var segment: MissionControlSegment = .defaultSegment
    /// Drives the Mission Control map: loading/loaded/error + pull-to-refresh + ~30s poll.
    @StateObject private var missionControl = MissionControlViewModel()

    var body: some View {
        VStack(spacing: 0) {
            segmentPicker

            switch segment {
            case .summary:
                summaryContent
            case .missionControl:
                missionControlContent
            }
        }
        .background(theme.background.screen)
        .onAppear { viewModel.onAppear() }
        .onDisappear {
            viewModel.onDisappear()
            missionControl.onDisappear()  // stop the map poll when leaving the Overview tab
        }
        .onChange(of: viewModel.spawnedSessionId) { _, newId in
            if let sessionId = newId {
                coordinator.pendingChatAgentId = sessionId
                coordinator.selectTab(.chat)
                viewModel.spawnedSessionId = nil
            }
        }
        .sheet(isPresented: $viewModel.showingCallsignPicker) {
            CallsignPickerView { callsign in
                viewModel.showingCallsignPicker = false
                Task<Void, Never> { await viewModel.startAgent(callsign: callsign) }
            }
        }
    }

    // MARK: - Segmented control (adj-208.3.4)

    private var segmentPicker: some View {
        Picker("View", selection: $segment) {
            ForEach(MissionControlSegment.allCases) { seg in
                Text(seg.title).tag(seg)
            }
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.top, CRTTheme.Spacing.sm)
        .padding(.bottom, CRTTheme.Spacing.xs)
    }

    /// The existing Overview dashboard — UNCHANGED (spec US3), just gated behind the Summary segment.
    @ViewBuilder
    private var summaryContent: some View {
        if viewModel.isLoading && viewModel.overview == nil {
            loadingSkeleton
        } else if let error = viewModel.errorMessage, viewModel.overview == nil {
            errorView(error)
        } else if let overview = viewModel.overview {
            overviewContent(overview)
        } else {
            emptyView
        }
    }

    // MARK: - Mission Control (adj-208.3.4)

    /// The Mission Control segment — the self-contained ``MissionControlTabView`` (map +
    /// per-feature intensity + project selector). Extracted from this screen (adj-209.3.2.1) so
    /// the feature is independently typecheckable and can't ripple into the Summary dashboard.
    private var missionControlContent: some View {
        MissionControlTabView(viewModel: missionControl)
    }

    // MARK: - Content

    @ViewBuilder
    private func overviewContent(_ overview: GlobalOverviewResponse) -> some View {
        ScrollView {
            VStack(spacing: CRTTheme.Spacing.lg) {
                // Stale data banner
                if viewModel.errorMessage != nil {
                    staleDataBanner
                }

                // Bridge warm-session status line (adj-202.10.3)
                bridgeWarmStatusLine

                // 0. Open Questions banner — shown only when there are open questions (adj-181.20)
                if !viewModel.openQuestions.isEmpty {
                    openQuestionsBanner(viewModel.openQuestions)
                }

                // 1. Agents with status (top element)
                agentsSection(overview.agents)

                // 2. Timeline Events (directly below agents — adj-157)
                timelineSection

                // 3. Unread messages grouped by agent
                unreadMessagesSection(overview.unreadMessages ?? [])

                // 4. Spending overview (loads independently)
                CostOverviewWidget()
            }
            .padding(.vertical, CRTTheme.Spacing.md)
            .padding(.horizontal, CRTTheme.Spacing.md)
        }
        .refreshable {
            await viewModel.refresh()
        }
    }

    /// Overview status line for the Bridge warm session (adj-202.10.3) — tells the Commander at a
    /// glance whether a pre-warmed avatar session is READY (green), WARMING (amber), or IDLE (dim:
    /// a tap will start a fresh ~5s session). Polled off GET /avatar/warm-status by the view model.
    @ViewBuilder
    private var bridgeWarmStatusLine: some View {
        let dotColor: Color = {
            switch viewModel.bridgeWarmState {
            case .ready:   return theme.colorPalette?.green ?? theme.bright
            case .warming: return theme.colorPalette?.yellow ?? CRTTheme.State.warning
            case .idle, .unknown: return theme.dim
            }
        }()
        let label: String = {
            switch viewModel.bridgeWarmState {
            case .ready:   return "BRIDGE · WARM SESSION READY"
            case .warming: return "BRIDGE · WARMING A SESSION…"
            case .idle:    return "BRIDGE · IDLE — NEW SESSION ON TAP"
            case .unknown: return "BRIDGE · STATUS UNAVAILABLE"
            }
        }()
        HStack(spacing: CRTTheme.Spacing.xs) {
            Circle().fill(dotColor).frame(width: 8, height: 8)
            CRTText(label, style: .caption, color: dotColor)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: - Open Questions Banner (adj-181.20)

    /// Tappable banner displayed above the Agents section when there are open questions.
    /// Hidden entirely when `questions` is empty.
    @ViewBuilder
    private func openQuestionsBanner(_ questions: [AgentQuestion]) -> some View {
        let hasBlocking = questions.contains { $0.urgency == .blocking }

        Button(action: { coordinator.navigate(to: .openQuestions) }) {
            CRTCard(style: .standard) {
                HStack(spacing: CRTTheme.Spacing.sm) {
                    // Urgency icon — triangle for blocking, question mark otherwise
                    Image(systemName: hasBlocking ? "exclamationmark.triangle.fill" : "questionmark.circle.fill")
                        .foregroundColor(hasBlocking ? CRTTheme.State.error : CRTTheme.State.warning)
                        .font(.system(size: 18))

                    VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                        CRTText("OPEN QUESTIONS", style: .subheader)
                        if hasBlocking {
                            CRTText(
                                "BLOCKING — GENERAL REQUIRED",
                                style: .caption,
                                color: CRTTheme.State.error
                            )
                        }
                    }

                    Spacer()

                    // Count badge
                    CRTText("\(questions.count)", style: .caption, color: .black)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(hasBlocking ? CRTTheme.State.error : CRTTheme.State.warning)
                        .clipShape(Capsule())

                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundColor(theme.dim)
                }
            }
        }
        .buttonStyle(.plain)
    }

    // MARK: - Agents Section

    @ViewBuilder
    private func agentsSection(_ agents: [AgentOverview]) -> some View {
        CRTCard(header: "AGENTS", headerBadge: "\(agents.count)") {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                // Action buttons row
                HStack(spacing: CRTTheme.Spacing.sm) {
                    // Start Agent button
                    // Tap = spawn with random callsign; Long-press = show callsign picker
                    CRTButton("START AGENT", variant: .secondary, size: .medium) {
                        if longPressTriggered {
                            longPressTriggered = false
                            return
                        }
                        Task<Void, Never> { await viewModel.startAgent() }
                    }
                    .simultaneousGesture(
                        LongPressGesture(minimumDuration: 0.5)
                            .onEnded { _ in
                                longPressTriggered = true
                                viewModel.showingCallsignPicker = true
                            }
                    )

                    // Trigger Update button — pings all agents for a status update
                    CRTButton(
                        viewModel.isBroadcasting ? "PINGING..." : "TRIGGER UPDATE",
                        variant: .secondary,
                        size: .medium
                    ) {
                        Task<Void, Never> { await viewModel.triggerUpdate() }
                    }
                    .disabled(viewModel.isBroadcasting)
                    .opacity(viewModel.isBroadcasting ? 0.6 : 1.0)
                }

                // Broadcast confirmation banner
                if let result = viewModel.broadcastResult {
                    HStack(spacing: CRTTheme.Spacing.xs) {
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundColor(CRTTheme.State.success)
                            .font(.system(size: 12))
                        CRTText(result.uppercased(), style: .caption, color: CRTTheme.State.success)
                    }
                    .transition(.opacity)
                    .animation(.easeInOut(duration: 0.3), value: viewModel.broadcastResult)
                }

                if agents.isEmpty {
                    VStack(spacing: CRTTheme.Spacing.sm) {
                        Image(systemName: "person.3")
                            .font(.system(size: 32))
                            .foregroundColor(theme.dim)
                        CRTText("NO ACTIVE AGENTS", style: .caption, color: theme.dim)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, CRTTheme.Spacing.sm)
                } else {
                    VStack(spacing: CRTTheme.Spacing.xs) {
                        ForEach(agents) { agent in
                            agentRow(agent)
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    coordinator.navigate(to: .agentDetail(member: crewMember(from: agent)))
                                }
                                .onLongPressGesture {
                                    coordinator.pendingChatAgentId = agent.name
                                    coordinator.selectTab(.chat)
                                }
                        }
                    }
                }
            }
        }
    }

    private func agentRow(_ agent: AgentOverview) -> some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            // Status dot
            Circle()
                .fill(statusColor(for: agent.status))
                .frame(width: 8, height: 8)

            // Name + status title (task description)
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                CRTText(agent.name.uppercased(), style: .body)
                if let task = agent.currentTask {
                    Text(task)
                        .font(CRTTheme.Typography.font(size: 11))
                        .foregroundColor(theme.primary.opacity(0.7))
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            Spacer()

            // Cost & context (stacked vertically)
            if agent.contextPercent != nil || agent.cost != nil {
                VStack(alignment: .trailing, spacing: 1) {
                    if let ctx = agent.contextPercent {
                        Text(String(format: "CTX %.0f%%", ctx))
                            .font(CRTTheme.Typography.font(size: 9, weight: .bold))
                            .foregroundColor(contextColor(for: ctx))
                    }
                    if let cost = agent.cost {
                        Text(String(format: "$%.2f", cost))
                            .font(CRTTheme.Typography.font(size: 9, weight: .regular))
                            .foregroundColor(theme.dim)
                    }
                }
            }

            // Status text
            CRTText(
                agent.status.uppercased(),
                style: .caption,
                color: statusColor(for: agent.status)
            )

            // Unread badge
            if agent.unreadCount > 0 {
                CRTText("\(agent.unreadCount)", style: .caption, color: .black)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(theme.primary)
                    .clipShape(Capsule())
            }

            Image(systemName: "chevron.right")
                .font(.system(size: 12, weight: .medium))
                .foregroundColor(theme.dim)
        }
        .padding(.vertical, CRTTheme.Spacing.sm)
        .padding(.horizontal, CRTTheme.Spacing.sm)
        .background(
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .fill(theme.dim.opacity(0.05))
        )
        .overlay(
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .stroke(statusColor(for: agent.status).opacity(0.3), lineWidth: 1)
        )
    }

    // MARK: - Unread Messages Section

    @ViewBuilder
    private func unreadMessagesSection(_ messages: [OverviewUnreadSummary]) -> some View {
        CRTCard(style: .standard) {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                HStack {
                    Image(systemName: "envelope.badge.fill")
                        .foregroundColor(theme.primary)
                    CRTText("UNREAD MESSAGES", style: .subheader)

                    Spacer()

                    if !messages.isEmpty {
                        let total = messages.reduce(0) { $0 + $1.unreadCount }
                        BadgeView("\(total) UNREAD", style: .status(.warning))
                    }
                }

                Divider()
                    .background(theme.dim.opacity(0.3))

                if messages.isEmpty {
                    EmptyStateView(
                        title: "NO UNREAD MESSAGES",
                        icon: "envelope.open"
                    )
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, CRTTheme.Spacing.sm)
                } else {
                    VStack(spacing: CRTTheme.Spacing.xs) {
                        ForEach(messages) { msg in
                            Button(action: {
                                coordinator.pendingChatAgentId = msg.agentId
                                coordinator.selectTab(.chat)
                            }) {
                                unreadRow(msg)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }

    private func unreadRow(_ msg: OverviewUnreadSummary) -> some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            CRTText(
                msg.agentId.uppercased(),
                style: .caption,
                color: theme.primary
            )
            .lineLimit(1)
            .frame(minWidth: 60, alignment: .leading)

            CRTText(
                truncatedBody(msg.latestBody),
                style: .caption,
                color: theme.dim
            )
            .lineLimit(1)

            Spacer()

            BadgeView("\(msg.unreadCount)", style: .count)

            Image(systemName: "chevron.right")
                .font(.system(size: 10))
                .foregroundColor(theme.dim)
        }
        .padding(CRTTheme.Spacing.xs)
        .background(
            RoundedRectangle(cornerRadius: 4)
                .fill(theme.dim.opacity(0.05))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 4)
                .stroke(theme.primary.opacity(0.2), lineWidth: 1)
        )
    }

    // MARK: - Timeline Section (adj-156 → adj-160: reuses TimelineRowView)

    private var timelineSection: some View {
        CRTCard(header: "TIMELINE", headerBadge: "\(viewModel.timelineEvents.count)") {
            if viewModel.timelineEvents.isEmpty {
                CRTText("NO RECENT EVENTS", style: .caption, color: theme.dim)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, CRTTheme.Spacing.lg)
            } else {
                VStack(spacing: 0) {
                    ForEach(viewModel.timelineEvents, id: \.id) { event in
                        TimelineRowView(
                            event: event,
                            onOpenTask: { coordinator.navigate(to: .taskDetail(id: $0)) },
                            onAction: { action in
                                if action.isChatNavigation {
                                    coordinator.pendingChatAgentId = event.agentId
                                    coordinator.navigate(to: .chat)
                                } else {
                                    coordinator.navigate(to: action.route)
                                }
                            }
                        )
                    }
                }
            }
        }
    }

    // MARK: - States

    private var loadingSkeleton: some View {
        VStack(spacing: CRTTheme.Spacing.lg) {
            CRTText("LOADING OVERVIEW...", style: .caption, color: theme.dim)
                .opacity(skeletonPulse ? 0.8 : 0.3)
                .animation(.easeInOut(duration: 1.0).repeatForever(autoreverses: true), value: skeletonPulse)
                .onAppear { skeletonPulse = true }

            ForEach(0..<3, id: \.self) { _ in
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
                    RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                        .fill(theme.dim.opacity(skeletonPulse ? 0.12 : 0.06))
                        .frame(width: 120, height: 16)
                    ForEach(0..<2, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                            .fill(theme.dim.opacity(skeletonPulse ? 0.08 : 0.03))
                            .frame(height: 44)
                    }
                }
                .padding(.horizontal, CRTTheme.Spacing.md)
            }
            .animation(.easeInOut(duration: 1.0).repeatForever(autoreverses: true), value: skeletonPulse)
        }
        .padding(.vertical, CRTTheme.Spacing.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder
    private func errorView(_ error: String) -> some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 48))
                .foregroundColor(CRTTheme.State.warning)

            CRTText("CONNECTION ERROR", style: .subheader, color: CRTTheme.State.warning)
            CRTText(error, style: .caption, color: theme.dim)
                .multilineTextAlignment(.center)

            CRTButton("RETRY", variant: .secondary, size: .medium) {
                viewModel.clearError()
                Task<Void, Never> { await viewModel.refresh() }
            }
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var staleDataBanner: some View {
        HStack(spacing: CRTTheme.Spacing.xs) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundColor(CRTTheme.State.warning)
                .font(.system(size: 12))
            VStack(alignment: .leading, spacing: 2) {
                CRTText("USING CACHED DATA", style: .caption, color: CRTTheme.State.warning)
                if let error = viewModel.errorMessage {
                    CRTText(error, style: .caption, color: theme.dim.opacity(0.6))
                }
            }
            Spacer()
            Button {
                viewModel.clearError()
                Task<Void, Never> { await viewModel.refresh() }
            } label: {
                CRTText("RETRY", style: .caption, color: CRTTheme.State.warning)
            }
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.xs)
        .background(CRTTheme.State.warning.opacity(0.1))
    }

    private var emptyView: some View {
        VStack(spacing: CRTTheme.Spacing.md) {
            Image(systemName: "antenna.radiowaves.left.and.right.slash")
                .font(.system(size: 40))
                .foregroundColor(theme.dim)
            CRTText("NO DATA", style: .subheader, color: theme.dim)
            CRTText("Could not load overview", style: .caption, color: theme.dim.opacity(0.6))

            CRTButton("RETRY", variant: .secondary, size: .medium) {
                Task<Void, Never> { await viewModel.refresh() }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: - Helpers

    private func crewMember(from agent: AgentOverview) -> CrewMember {
        CrewMember(
            id: agent.id,
            name: agent.name,
            type: .agent,
            status: CrewMemberStatus(rawValue: agent.status) ?? .idle,
            currentTask: agent.currentTask,
            unreadMail: agent.unreadCount,
            sessionId: agent.sessionId,
            cost: agent.cost,
            contextPercent: agent.contextPercent,
            personaId: agent.personaId
        )
    }

    private func statusColor(for status: String) -> Color {
        switch status.lowercased() {
        case "working": return CRTTheme.State.success
        case "idle": return CRTTheme.State.info
        case "blocked": return CRTTheme.State.error
        default: return CRTTheme.State.offline
        }
    }

    private func contextColor(for percent: Double) -> Color {
        switch percent {
        case ..<50: return theme.primary
        case 50..<75: return CRTTheme.State.warning
        case 75..<90: return Color(red: 1.0, green: 0.5, blue: 0.0)
        default: return CRTTheme.State.error
        }
    }

    private func truncatedBody(_ body: String) -> String {
        let oneLine = body.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
        if oneLine.count <= 60 { return oneLine }
        return String(oneLine.prefix(60)) + "..."
    }
}
