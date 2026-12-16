import SwiftUI
import AdjutantKit

/// Mode for the send-to-agent sheet.
enum SendToAgentMode: Identifiable {
    case execute
    case discuss

    var id: String {
        switch self {
        case .execute: return "execute"
        case .discuss: return "discuss"
        }
    }

    var skillName: String {
        switch self {
        case .execute: return "execute-proposal"
        case .discuss: return "discuss-proposal"
        }
    }

    func trigger(proposalId: String) -> String {
        "Use /\(skillName) \(proposalId)"
    }
}

/// Sheet for choosing which agent gets a proposal. The agent is sent a message asking it to use the
/// proposal skill: a Claude session gets it when it next stops, or is woken if it is idle. New
/// sessions are started in the Claude app.
struct SendToAgentSheet: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var coordinator: AppCoordinator

    let proposal: Proposal
    var mode: SendToAgentMode = .execute
    let onSent: (String) -> Void

    @State private var agents: [CrewMember] = []
    @State private var selectedAgent: String?
    @State private var isLoadingAgents = true

    @State private var isSending = false
    @State private var errorMessage: String?

    private let apiClient = AppState.shared.apiClient

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                proposalSummary
                content
                if let errorMessage {
                    errorBanner(errorMessage)
                }
                actionBar
            }
            .background(theme.background.screen)
            .navigationTitle("")
            .toolbar {
                ToolbarItem(placement: .principal) {
                    CRTText(
                        mode == .discuss ? "DISCUSS WITH AGENT" : "SEND TO AGENT",
                        style: .subheader,
                        glowIntensity: .medium
                    )
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        CRTText("CANCEL", style: .caption, color: theme.dim)
                    }
                    .disabled(isSending)
                }
            }
        }
        .task {
            await loadAgents()
        }
    }

    // MARK: - Proposal Summary

    private var proposalSummary: some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            CRTText(
                proposal.title.uppercased(),
                style: .body,
                glowIntensity: .subtle
            )
            .lineLimit(1)

            Spacer()

            let badgeColor = proposal.type == .product ? CRTTheme.State.success : CRTTheme.State.warning
            Text(proposal.type.rawValue.uppercased())
                .font(CRTTheme.Typography.font(size: 9, weight: .bold))
                .tracking(CRTTheme.Typography.letterSpacing)
                .foregroundColor(badgeColor)
                .padding(.horizontal, CRTTheme.Spacing.xs)
                .padding(.vertical, 2)
                .overlay(
                    RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                        .stroke(badgeColor.opacity(0.5), lineWidth: 1)
                )
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
        .background(theme.dim.opacity(0.05))
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        ScrollView {
            existingAgentList
        }
        .frame(minHeight: 200)
    }

    // MARK: - Existing Agent List

    private var existingAgentList: some View {
        VStack(spacing: CRTTheme.Spacing.xs) {
            if isLoadingAgents {
                LoadingIndicator(size: .small)
                    .frame(maxWidth: .infinity, minHeight: 120)
            } else if agents.isEmpty {
                CRTText(
                    "NO ACTIVE AGENTS FOUND. START A CLAUDE SESSION IN THIS PROJECT FIRST.",
                    style: .body,
                    glowIntensity: .subtle,
                    color: theme.dim
                )
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 120)
            } else {
                ForEach(agents) { agent in
                    agentRow(agent)
                }
            }
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
    }

    private func agentRow(_ agent: CrewMember) -> some View {
        let isSelected = selectedAgent == agent.name
        let statusColor = agent.status.badge.color

        return Button {
            withAnimation(.easeInOut(duration: 0.1)) {
                selectedAgent = agent.name
            }
            #if canImport(UIKit)
            let impact = UIImpactFeedbackGenerator(style: .light)
            impact.impactOccurred()
            #endif
        } label: {
            HStack(spacing: CRTTheme.Spacing.sm) {
                Circle()
                    .fill(statusColor)
                    .frame(width: 6, height: 6)
                    .crtGlow(color: statusColor, radius: 3, intensity: 0.4)

                CRTText(
                    agent.name.uppercased(),
                    style: .body,
                    glowIntensity: isSelected ? .medium : .subtle,
                    color: isSelected ? theme.primary : theme.dim
                )

                CRTText(
                    agent.status.rawValue.uppercased(),
                    style: .caption,
                    glowIntensity: .none,
                    color: statusColor
                )

                Spacer()

                if let task = agent.currentTask, !task.isEmpty {
                    Text(task.count > 25 ? String(task.prefix(25)) + "..." : task)
                        .font(CRTTheme.Typography.font(size: 9))
                        .foregroundColor(theme.dim.opacity(0.6))
                        .lineLimit(1)
                }

                if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 14))
                        .foregroundColor(theme.primary)
                }
            }
            .padding(.vertical, CRTTheme.Spacing.sm)
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .background(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .fill(isSelected ? theme.primary.opacity(0.1) : theme.dim.opacity(0.03))
            )
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(
                        isSelected ? theme.primary.opacity(0.5) : theme.dim.opacity(0.1),
                        lineWidth: 1
                    )
            )
        }
        .buttonStyle(.plain)
    }

    // MARK: - Error Banner

    private func errorBanner(_ message: String) -> some View {
        HStack(spacing: CRTTheme.Spacing.xs) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12))
            Text("ERROR: \(message)")
                .font(CRTTheme.Typography.font(size: 11))
        }
        .foregroundColor(CRTTheme.State.error)
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.xs)
    }

    // MARK: - Action Bar

    private var actionBar: some View {
        HStack(spacing: CRTTheme.Spacing.md) {
            Spacer()
            CRTButton(
                "SEND MESSAGE",
                variant: .primary,
                size: .large,
                isLoading: isSending
            ) {
                Task<Void, Never> { await handleSend() }
            }
            .disabled(selectedAgent == nil || isSending)
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.md)
    }

    // MARK: - Data Loading

    private func loadAgents() async {
        isLoadingAgents = true
        do {
            let all = try await apiClient.getAgents()
            agents = all.filter { $0.status != .offline }
            isLoadingAgents = false
        } catch {
            agents = []
            isLoadingAgents = false
        }
    }

    // MARK: - Actions

    private func handleSend() async {
        guard let agentName = selectedAgent else { return }
        isSending = true
        errorMessage = nil

        // Always use the skill trigger format — the skill fetches the full
        // proposal from the backend.  Sending raw text caused agents to
        // interpret proposal descriptions as work instructions (adj-ckku).
        let messageBody = mode.trigger(proposalId: proposal.id)

        do {
            _ = try await apiClient.sendChatMessage(
                agentId: agentName,
                body: messageBody,
                threadId: "proposal-\(proposal.id)"
            )

            #if canImport(UIKit)
            let feedback = UINotificationFeedbackGenerator()
            feedback.notificationOccurred(.success)
            #endif

            isSending = false
            onSent(agentName)

            coordinator.pendingChatAgentId = agentName
            coordinator.selectTab(.chat)
            dismiss()
        } catch {
            isSending = false
            errorMessage = error.localizedDescription
        }
    }
}

// MARK: - Preview

#Preview("SendToAgentSheet - Execute") {
    SendToAgentSheet(
        proposal: Proposal(
            id: "test-1",
            author: "test-agent",
            title: "Improve UX",
            description: "Add onboarding flow",
            type: .product,
            status: .accepted,
            createdAt: "2026-02-24T00:00:00Z",
            updatedAt: "2026-02-24T01:00:00Z"
        ),
        mode: .execute,
        onSent: { _ in }
    )
    .environmentObject(AppCoordinator())
}

#Preview("SendToAgentSheet - Discuss") {
    SendToAgentSheet(
        proposal: Proposal(
            id: "test-2",
            author: "test-agent",
            title: "Refactor database layer",
            description: "Migrate to PostgreSQL",
            type: .engineering,
            status: .pending,
            createdAt: "2026-02-24T00:00:00Z",
            updatedAt: "2026-02-24T01:00:00Z"
        ),
        mode: .discuss,
        onSent: { _ in }
    )
    .environmentObject(AppCoordinator())
}
