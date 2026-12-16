import SwiftUI
import AdjutantKit

/// Detail view for a single proposal showing full content and action buttons.
struct ProposalDetailView: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator
    @StateObject private var viewModel: ProposalDetailViewModel
    @State private var sendToAgentMode: SendToAgentMode?
    @State private var commentsExpanded = true
    @State private var revisionsExpanded = false
    @State private var showCopiedFeedback = false
    @FocusState private var isWriting: Bool

    init(proposalId: String) {
        _viewModel = StateObject(wrappedValue: ProposalDetailViewModel(proposalId: proposalId))
    }

    var body: some View {
        ScrollViewReader { page in
            ScrollView {
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.md) {
                    if viewModel.isLoading {
                        LoadingIndicator()
                            .frame(maxWidth: .infinity, minHeight: 200)
                    } else if let proposal = viewModel.proposal {
                        titleCard(proposal)
                        badgesCard(proposal)
                        metadataCard(proposal)
                        if proposal.confidenceScore != nil {
                            confidenceCard(proposal)
                        }
                        descriptionCard(proposal)
                        ProposalSharingCard(proposal: proposal)
                        commentsSection(in: page)
                        revisionsSection
                        actionsCard(proposal)
                    } else if let error = viewModel.errorMessage {
                        errorView(error)
                    }
                }
                .padding(CRTTheme.Spacing.md)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            if viewModel.proposal != nil, let error = viewModel.errorMessage {
                ErrorBanner(message: error, onDismiss: { viewModel.clearError() })
                    .padding(CRTTheme.Spacing.sm)
                    .background(theme.background.screen)
            }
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
                CRTText("PROPOSAL DETAIL", style: .subheader, glowIntensity: .subtle)
            }
        }
        .onAppear {
            viewModel.onAppear()
        }
        .onDisappear {
            viewModel.onDisappear()
        }
        .alert("SENT TO AGENT", isPresented: $viewModel.sendSuccess) {
            Button("OK") { }
        } message: {
            Text("The proposal was sent to the agent to plan and carry out.")
        }
        .sheet(item: $sendToAgentMode) { mode in
            if let proposal = viewModel.proposal {
                SendToAgentSheet(proposal: proposal, mode: mode) { _ in
                    // For discuss mode, skip the alert — we navigate straight to chat
                    if mode == .execute {
                        viewModel.markSentToAgent()
                    }
                }
            }
        }
    }

    // MARK: - Title Card

    @ViewBuilder
    private func titleCard(_ proposal: Proposal) -> some View {
        CRTCard(header: "TITLE") {
            CRTText(proposal.title, style: .body, glowIntensity: .medium)
                .fixedSize(horizontal: false, vertical: true)
        }
        .crtCardStyle(.elevated)
    }

    // MARK: - Badges Card

    @ViewBuilder
    private func badgesCard(_ proposal: Proposal) -> some View {
        CRTCard(header: "CLASSIFICATION") {
            HStack(spacing: CRTTheme.Spacing.md) {
                // Type badge
                typeBadge(proposal.type)

                // Status badge
                statusBadge(proposal.status)

                Spacer()
            }
        }
    }

    @ViewBuilder
    private func typeBadge(_ type: ProposalType) -> some View {
        let color = typeBadgeColor(type)
        Text(type.rawValue.uppercased())
            .font(CRTTheme.Typography.font(size: 10, weight: .bold))
            .tracking(CRTTheme.Typography.letterSpacing)
            .foregroundColor(color)
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .padding(.vertical, CRTTheme.Spacing.xxs)
            .background(color.opacity(0.15))
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(color.opacity(0.4), lineWidth: 1)
            )
            .cornerRadius(CRTTheme.CornerRadius.sm)
            .crtGlow(color: color, radius: 2, intensity: 0.2)
    }

    @ViewBuilder
    private func statusBadge(_ status: ProposalStatus) -> some View {
        let color = statusColor(status)
        Text(status.rawValue.uppercased())
            .font(CRTTheme.Typography.font(size: 10, weight: .bold))
            .tracking(CRTTheme.Typography.letterSpacing)
            .foregroundColor(color)
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .padding(.vertical, CRTTheme.Spacing.xxs)
            .background(color.opacity(0.15))
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(color.opacity(0.4), lineWidth: 1)
            )
            .cornerRadius(CRTTheme.CornerRadius.sm)
            .crtGlow(color: color, radius: 2, intensity: 0.2)
    }

    // MARK: - Metadata Card

    @ViewBuilder
    private func metadataCard(_ proposal: Proposal) -> some View {
        CRTCard(header: "METADATA") {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                metadataRow("AUTHOR:", value: proposal.author)
                metadataRow("CREATED:", value: viewModel.formattedCreatedDate)
                metadataRow("UPDATED:", value: viewModel.formattedUpdatedDate)
            }
        }
        .crtCardStyle(.minimal)
    }

    @ViewBuilder
    private func metadataRow(_ label: String, value: String) -> some View {
        HStack {
            CRTText(label, style: .caption, glowIntensity: .subtle)
                .foregroundColor(theme.dim)
                .frame(width: 80, alignment: .leading)
            CRTText(value, style: .body, glowIntensity: .subtle)
        }
    }

    // MARK: - Confidence Card

    @ViewBuilder
    private func confidenceCard(_ proposal: Proposal) -> some View {
        CRTCard(header: "CONFIDENCE") {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                // Composite score + classification
                if let score = proposal.confidenceScore {
                    HStack(alignment: .firstTextBaseline, spacing: CRTTheme.Spacing.sm) {
                        Text("\(score)")
                            .font(CRTTheme.Typography.font(size: 32, weight: .bold).monospaced())
                            .foregroundColor(confidenceColor(score))
                            .crtGlow(color: confidenceColor(score), radius: 4, intensity: 0.3)

                        if let classification = proposal.classification {
                            Text(classification)
                                .font(CRTTheme.Typography.font(size: 14, weight: .bold))
                                .tracking(CRTTheme.Typography.letterSpacing)
                                .foregroundColor(confidenceColor(score))
                        }

                        Spacer()
                    }
                }

                // Signal breakdown
                if let signals = proposal.confidenceSignals, !signals.isEmpty {
                    Divider()
                        .background(theme.dim.opacity(0.3))

                    VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
                        signalRow(label: "CONSENSUS", signals: signals, key: "reviewerConsensus")
                        signalRow(label: "CLARITY", signals: signals, key: "specClarity")
                        signalRow(label: "ALIGNMENT", signals: signals, key: "codebaseAlignment")
                        signalRow(label: "RISK", signals: signals, key: "riskAssessment")
                        signalRow(label: "HISTORY", signals: signals, key: "historicalSuccess")
                    }
                }

                // Review round
                if let round = proposal.reviewRound {
                    Divider()
                        .background(theme.dim.opacity(0.3))

                    HStack {
                        CRTText("REVIEW ROUND:", style: .caption, glowIntensity: .subtle)
                            .foregroundColor(theme.dim)
                        Text("\(round)")
                            .font(CRTTheme.Typography.font(size: 12, weight: .bold).monospaced())
                            .foregroundColor(theme.bright)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func signalRow(label: String, signals: [String: Double], key: String) -> some View {
        let value = signals[key] ?? 0
        let score = Int(value)
        HStack(spacing: CRTTheme.Spacing.xs) {
            Text(label)
                .font(CRTTheme.Typography.font(size: 10, weight: .medium))
                .tracking(CRTTheme.Typography.letterSpacing)
                .foregroundColor(theme.dim)
                .frame(width: 90, alignment: .leading)

            GeometryReader { geometry in
                ZStack(alignment: .leading) {
                    // Background track
                    RoundedRectangle(cornerRadius: 2)
                        .fill(theme.dim.opacity(0.15))
                        .frame(height: 6)

                    // Filled bar
                    RoundedRectangle(cornerRadius: 2)
                        .fill(confidenceColor(score))
                        .frame(width: geometry.size.width * CGFloat(value) / 100.0, height: 6)
                }
            }
            .frame(height: 6)

            Text("\(score)")
                .font(CRTTheme.Typography.font(size: 10, weight: .bold).monospaced())
                .foregroundColor(theme.bright)
                .frame(width: 28, alignment: .trailing)
        }
    }

    private func confidenceColor(_ score: Int) -> Color {
        if score >= 80 { return CRTTheme.State.success }
        if score >= 60 { return CRTTheme.State.warning }
        if score >= 40 { return CRTTheme.State.info }
        return CRTTheme.State.error
    }

    // MARK: - Description Card

    @ViewBuilder
    private func descriptionCard(_ proposal: Proposal) -> some View {
        CRTCard(header: "DESCRIPTION") {
            ZStack(alignment: .topTrailing) {
                MarkdownTextView(proposal.description)
                    .foregroundColor(theme.textPrimary)
                    .contentShape(Rectangle())
                    .onLongPressGesture {
                        UIPasteboard.general.string = proposal.description
                        let impact = UIImpactFeedbackGenerator(style: .medium)
                        impact.impactOccurred()
                        withAnimation(.easeInOut(duration: CRTTheme.Animation.fast)) {
                            showCopiedFeedback = true
                        }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                            withAnimation(.easeInOut(duration: CRTTheme.Animation.fast)) {
                                showCopiedFeedback = false
                            }
                        }
                    }

                if showCopiedFeedback {
                    Text("COPIED")
                        .font(CRTTheme.Typography.font(size: 11, weight: .bold))
                        .foregroundColor(theme.background.screen)
                        .padding(.horizontal, CRTTheme.Spacing.xs)
                        .padding(.vertical, CRTTheme.Spacing.xxs)
                        .background(theme.primary)
                        .cornerRadius(CRTTheme.CornerRadius.sm)
                        .transition(.opacity)
                }
            }
        }
    }

    // MARK: - Actions Card

    @ViewBuilder
    private func actionsCard(_ proposal: Proposal) -> some View {
        CRTCard(header: "ACTIONS") {
            switch proposal.status {
            case .pending:
                HStack(spacing: CRTTheme.Spacing.sm) {
                    acceptButton
                    discussButton
                    CRTButton("DISMISS", variant: .danger, size: .medium) {
                        Task<Void, Never> { await viewModel.dismiss() }
                    }
                }

            case .accepted:
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                    HStack(spacing: CRTTheme.Spacing.xs) {
                        Circle()
                            .fill(CRTTheme.State.success)
                            .frame(width: 8, height: 8)
                        CRTText("ACCEPTED", style: .subheader, glowIntensity: .medium)
                            .foregroundColor(CRTTheme.State.success)
                    }

                    HStack(spacing: CRTTheme.Spacing.md) {
                        CRTButton("COMPLETE", variant: .secondary, size: .medium) {
                            Task<Void, Never> { await viewModel.complete() }
                        }

                        CRTButton("SEND TO AGENT", variant: .primary, size: .large) {
                            sendToAgentMode = .execute
                        }
                        .crtGlow(color: theme.primary, radius: 8, intensity: 0.4)
                    }
                }

            case .completed:
                HStack(spacing: CRTTheme.Spacing.xs) {
                    Circle()
                        .fill(CRTTheme.State.info)
                        .frame(width: 8, height: 8)
                    CRTText("COMPLETED", style: .subheader, glowIntensity: .medium)
                        .foregroundColor(CRTTheme.State.info)
                }

            case .dismissed:
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                    HStack(spacing: CRTTheme.Spacing.xs) {
                        Circle()
                            .fill(CRTTheme.State.error)
                            .frame(width: 8, height: 8)
                        CRTText("DISMISSED", style: .subheader, glowIntensity: .none)
                            .foregroundColor(theme.dim)
                    }

                    // You may have changed your mind, or touched DISMISS by accident.
                    HStack(spacing: CRTTheme.Spacing.sm) {
                        acceptButton
                        discussButton
                    }
                }
            }
        }
    }

    private var acceptButton: some View {
        CRTButton("ACCEPT", variant: .primary, size: .medium) {
            Task<Void, Never> { await viewModel.accept() }
        }
    }

    private var discussButton: some View {
        CRTButton("DISCUSS", variant: .secondary, size: .medium) {
            sendToAgentMode = .discuss
        }
    }

    // MARK: - Comments Section

    @ViewBuilder
    private func commentsSection(in page: ScrollViewProxy) -> some View {
        CRTCard {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                // Header with toggle
                Button {
                    withAnimation(.easeInOut(duration: CRTTheme.Animation.fast)) {
                        commentsExpanded.toggle()
                    }
                } label: {
                    HStack(spacing: CRTTheme.Spacing.xs) {
                        Image(systemName: commentsExpanded ? "chevron.down" : "chevron.right")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundColor(theme.dim)
                        CRTText("COMMENTS", style: .caption, glowIntensity: .subtle)
                        if !viewModel.comments.isEmpty {
                            Text("\(viewModel.comments.count)")
                                .font(CRTTheme.Typography.font(size: 10, weight: .bold))
                                .foregroundColor(theme.primary)
                                .padding(.horizontal, CRTTheme.Spacing.xxs + 2)
                                .padding(.vertical, 1)
                                .background(theme.primary.opacity(0.15))
                                .cornerRadius(CRTTheme.CornerRadius.sm)
                        }
                        Spacer()
                    }
                }
                .buttonStyle(.plain)

                if commentsExpanded {
                    if viewModel.comments.isEmpty {
                        CRTText("NO COMMENTS YET", style: .caption, glowIntensity: .none)
                            .foregroundColor(theme.dim)
                            .padding(.vertical, CRTTheme.Spacing.xs)
                    } else {
                        ForEach(viewModel.comments) { comment in
                            commentRow(comment)
                        }
                    }

                    // Comment input
                    commentInputRow
                        .staysInSight(whileWriting: isWriting, in: page)
                }
            }
        }
    }

    @ViewBuilder
    private func commentRow(_ comment: ProposalComment) -> some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
            HStack(spacing: CRTTheme.Spacing.xs) {
                CRTText(TaskFormat.person(comment.author).uppercased(), style: .caption, glowIntensity: .subtle)
                    .foregroundColor(theme.primary)
                Spacer()
                CRTText(comment.relativeDate, style: .caption, glowIntensity: .none)
                    .foregroundColor(theme.dim)
            }
            MarkdownTextView(comment.body)
                .foregroundColor(theme.textPrimary)
                .textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(CRTTheme.Spacing.xs)
        .background(theme.background.elevated.opacity(0.5))
        .overlay(
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .stroke(theme.dim.opacity(0.2), lineWidth: 1)
        )
        .cornerRadius(CRTTheme.CornerRadius.sm)
    }

    @ViewBuilder
    private var commentInputRow: some View {
        HStack(alignment: .bottom, spacing: CRTTheme.Spacing.xs) {
            CRTTextField("Add a comment...", text: $viewModel.commentDraft, axis: .vertical)
                .focused($isWriting)

            CRTButton(
                "SEND",
                variant: .primary,
                size: .small,
                isLoading: viewModel.isPostingComment
            ) {
                Task<Void, Never> { await viewModel.postComment() }
            }
            .disabled(viewModel.commentDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || viewModel.isPostingComment)
        }
    }

    // MARK: - Revisions Section

    @ViewBuilder
    private var revisionsSection: some View {
        if !viewModel.revisions.isEmpty {
            CRTCard {
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                    // Header with toggle
                    Button {
                        withAnimation(.easeInOut(duration: CRTTheme.Animation.fast)) {
                            revisionsExpanded.toggle()
                        }
                    } label: {
                        HStack(spacing: CRTTheme.Spacing.xs) {
                            Image(systemName: revisionsExpanded ? "chevron.down" : "chevron.right")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundColor(theme.dim)
                            CRTText("REVISION HISTORY", style: .caption, glowIntensity: .subtle)
                            Text("\(viewModel.revisions.count)")
                                .font(CRTTheme.Typography.font(size: 10, weight: .bold))
                                .foregroundColor(CRTTheme.State.info)
                                .padding(.horizontal, CRTTheme.Spacing.xxs + 2)
                                .padding(.vertical, 1)
                                .background(CRTTheme.State.info.opacity(0.15))
                                .cornerRadius(CRTTheme.CornerRadius.sm)
                            Spacer()
                        }
                    }
                    .buttonStyle(.plain)

                    if revisionsExpanded {
                        ForEach(viewModel.revisions) { revision in
                            revisionRow(revision)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func revisionRow(_ revision: ProposalRevision) -> some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
            HStack(spacing: CRTTheme.Spacing.xs) {
                Text("R\(revision.revisionNumber)")
                    .font(CRTTheme.Typography.font(size: 11, weight: .bold))
                    .foregroundColor(CRTTheme.State.info)
                CRTText(revision.author.uppercased(), style: .caption, glowIntensity: .subtle)
                    .foregroundColor(theme.dim)
                Spacer()
                CRTText(revision.relativeDate, style: .caption, glowIntensity: .none)
                    .foregroundColor(theme.dim)
            }
            if !revision.changelog.isEmpty {
                MarkdownTextView(revision.changelog, fontSize: 12)
                    .foregroundColor(theme.textPrimary.opacity(0.8))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(CRTTheme.Spacing.xs)
        .background(theme.background.elevated.opacity(0.3))
        .overlay(
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .stroke(CRTTheme.State.info.opacity(0.2), lineWidth: 1)
        )
        .cornerRadius(CRTTheme.CornerRadius.sm)
    }

    // MARK: - Error View

    @ViewBuilder
    private func errorView(_ error: String) -> some View {
        CRTCard {
            VStack(spacing: CRTTheme.Spacing.md) {
                CRTText("ERROR", style: .subheader, color: CRTTheme.State.error)
                CRTText(error, style: .body, glowIntensity: .subtle)
                    .foregroundColor(theme.dim)

                CRTButton("RETRY", variant: .secondary) {
                    Task<Void, Never> {
                        await viewModel.loadProposal()
                    }
                }
            }
            .frame(maxWidth: .infinity)
        }
    }

    // MARK: - Helpers

    private func typeBadgeColor(_ type: ProposalType) -> Color {
        switch type {
        case .product:
            return CRTTheme.State.success
        case .engineering:
            return CRTTheme.State.warning
        }
    }

    private func statusColor(_ status: ProposalStatus) -> Color {
        switch status {
        case .pending:
            return theme.primary
        case .accepted:
            return CRTTheme.State.success
        case .completed:
            return CRTTheme.State.info
        case .dismissed:
            return CRTTheme.State.error
        }
    }
}

// MARK: - Sharing Card (adj-200, Path D / US4)

/// "READ AS PAGE" + publish toggle + share-link controls for a proposal.
///
/// Owns an AdjutantKit ``ProposalSharingViewModel`` (the unit-tested publish/share
/// logic). Instantiated only once the parent has a loaded proposal, so the
/// `@StateObject` initial value always has a real proposal.
private struct ProposalSharingCard: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator
    @StateObject private var sharing: ProposalSharingViewModel
    @State private var sharedLink: URL?

    private let proposalId: String

    init(proposal: Proposal) {
        self.proposalId = proposal.id
        _sharing = StateObject(wrappedValue: ProposalSharingViewModel(
            proposal: proposal,
            apiClient: AppState.shared.apiClient
        ))
    }

    var body: some View {
        CRTCard(header: "SHARE") {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                visibilityRow

                HStack(spacing: CRTTheme.Spacing.md) {
                    if sharing.proposal.hasPage {
                        CRTButton("READ AS PAGE", variant: .secondary, size: .medium) {
                            coordinator.navigate(to: .proposalWebView(id: proposalId))
                        }
                    }

                    CRTButton(
                        sharing.isPublished ? "UNPUBLISH" : "PUBLISH",
                        variant: sharing.isPublished ? .danger : .primary,
                        size: .medium,
                        isLoading: sharing.isWorking
                    ) {
                        Task<Void, Never> { await sharing.togglePublished() }
                    }
                    .disabled(sharing.isWorking)

                    Spacer()
                }

                if let url = sharing.shareURL {
                    CRTButton("SHARE LINK", variant: .secondary, size: .small) {
                        sharedLink = url
                    }
                    CRTText(url.absoluteString, style: .mono, glowIntensity: .none, color: theme.dim)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                }

                if let error = sharing.errorMessage {
                    CRTText(error, style: .caption, glowIntensity: .none)
                        .foregroundColor(CRTTheme.State.error)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .shareSheet(for: $sharedLink)
    }

    @ViewBuilder
    private var visibilityRow: some View {
        let isPublic = sharing.isPublished
        let color = isPublic ? CRTTheme.State.success : theme.dim
        HStack(spacing: CRTTheme.Spacing.xs) {
            Circle()
                .fill(color)
                .frame(width: 8, height: 8)
            CRTText(isPublic ? "PUBLIC" : "PRIVATE", style: .caption, glowIntensity: .subtle)
                .foregroundColor(color)
            Spacer()
        }
    }
}

// MARK: - Preview

#Preview("Proposal Detail") {
    NavigationStack {
        ProposalDetailView(proposalId: "test-proposal-id")
    }
    .environmentObject(AppCoordinator())
}
