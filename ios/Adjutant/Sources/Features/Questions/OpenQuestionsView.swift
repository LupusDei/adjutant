import SwiftUI
import AdjutantKit

/// Pip-Boy themed triage screen for open agent questions (adj-181.5 / US4).
///
/// Displays all open questions sorted blocking→high→normal→low then oldest-first.
/// Each row shows: urgency badge, agent, category chip, body, expandable context,
/// suggested-option quick-pick buttons, free-text answer box, and a dismiss action.
///
/// Deep-linked from the `question:new` APNS push via `adjutant://questions`
/// (handled in `AppCoordinator`).
struct OpenQuestionsView: View {
    @Environment(\.crtTheme) private var theme
    /// A `@StateObject`, so that the questions stay when the view above is drawn again.
    @StateObject private var viewModel: OpenQuestionsViewModel

    init(viewModel: @autoclosure @escaping () -> OpenQuestionsViewModel) {
        _viewModel = StateObject(wrappedValue: viewModel())
    }

    var body: some View {
        VStack(spacing: 0) {
            filterBar
            questionList
        }
        .background(theme.background.screen)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .enableSwipeBack()
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) { CRTBackButton() }
            ToolbarItem(placement: .principal) {
                CRTText("OPEN QUESTIONS", style: .subheader, glowIntensity: .subtle)
            }
        }
        .onAppear { viewModel.onAppear() }
        .onDisappear { viewModel.onDisappear() }
    }

    // MARK: - Filter Bar

    private var filterBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                // Urgency filter
                ForEach(QuestionUrgency.allCases.reversed(), id: \.self) { urgency in
                    FilterChip(
                        label: urgency.rawValue.uppercased(),
                        isActive: viewModel.filterUrgency == urgency,
                        color: urgencyColor(urgency)
                    ) {
                        if viewModel.filterUrgency == urgency {
                            viewModel.filterUrgency = nil
                        } else {
                            viewModel.filterUrgency = urgency
                        }
                    }
                }

                Divider()
                    .frame(height: 16)
                    .background(theme.primary.opacity(0.3))

                // Category filter
                ForEach(QuestionCategory.allCases, id: \.self) { category in
                    FilterChip(
                        label: category.displayName,
                        isActive: viewModel.filterCategory == category,
                        color: theme.primary
                    ) {
                        if viewModel.filterCategory == category {
                            viewModel.filterCategory = nil
                        } else {
                            viewModel.filterCategory = category
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .overlay(alignment: .bottom) {
            Divider().background(theme.primary.opacity(0.15))
        }
    }

    // MARK: - Question List

    private var questionList: some View {
        ScrollViewReader { page in
            questions(in: page)
        }
    }

    private func questions(in page: ScrollViewProxy) -> some View {
        ScrollView {
            LazyVStack(spacing: 1) {
                if !viewModel.hasLoaded, viewModel.isLoading {
                    LoadingIndicator(size: .medium).padding(.top, 120)
                }
                if let error = viewModel.errorMessage {
                    ErrorBanner(
                        message: error,
                        onRetry: viewModel.hasLoaded ? nil : { Task { await viewModel.loadQuestions() } },
                        onDismiss: { viewModel.clearError() }
                    )
                    .padding(8)
                }
                ForEach(viewModel.filteredQuestions) { question in
                    QuestionRow(
                        question: question,
                        page: page,
                        onAnswer: { body, option in
                            await viewModel.answer(questionId: question.id, answerBody: body, chosenOption: option)
                        },
                        onDismiss: { await viewModel.dismiss(questionId: question.id) }
                    )
                }
                if viewModel.hasLoaded, viewModel.filteredQuestions.isEmpty {
                    emptyState.padding(.top, 120)
                }
            }
            .padding(.vertical, 8)
        }
        .scrollDismissesKeyboard(.interactively)
        .pullToRefresh { await viewModel.loadQuestions() }
    }

    private var emptyState: some View {
        VStack(spacing: 16) {
            if viewModel.questions.isEmpty {
                CRTText("> NO OPEN QUESTIONS", style: .body, glowIntensity: .subtle, color: theme.dim)
                CRTText("ALL AGENTS UNBLOCKED", style: .caption, glowIntensity: .none, color: theme.dim)
            } else {
                CRTText("> NONE WITH THIS FILTER", style: .body, glowIntensity: .subtle, color: theme.dim)
                CRTText("\(viewModel.questions.count) OPEN IN ALL", style: .caption, glowIntensity: .none, color: theme.dim)
            }
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: - Helpers

    private func urgencyColor(_ urgency: QuestionUrgency) -> Color {
        switch urgency {
        case .blocking: return .red
        case .high:     return .orange
        case .normal:   return theme.primary
        case .low:      return theme.dim
        }
    }
}

// MARK: - QuestionRow

/// A single triage row: urgency badge, agent, category chip, body,
/// expandable context, suggested-option quick-pick, free-text answer, dismiss.
private struct QuestionRow: View {
    @Environment(\.crtTheme) private var theme
    let question: AgentQuestion
    let page: ScrollViewProxy
    var onAnswer: (String?, String?) async -> Void
    var onDismiss: () async -> Void

    @State private var isContextExpanded = false
    /// Stays until the question is gone, so that nothing is lost when the answer can't be sent.
    @State private var answerText = ""
    @State private var isSending = false
    @State private var isAskingToDismiss = false
    @FocusState private var isWriting: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            rowHeader
            bodyText
            contextBlock
            suggestedOptions
            VStack(alignment: .leading, spacing: 10) {
                freeTextAnswer
                actionRow
            }
            .staysInSight(whileWriting: isWriting, in: page)
        }
        .disabled(isSending)
        // Expand to fill the scroll view width so FlowLayout receives a finite
        // container width and chips never overflow horizontally (adj-181.24).
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(theme.background.panel)
        .overlay(
            RoundedRectangle(cornerRadius: 2)
                .stroke(urgencyBorderColor, lineWidth: 1)
        )
        .padding(.horizontal, 8)
        .padding(.vertical, 2)
    }

    private func send(_ action: @escaping () async -> Void) {
        isSending = true
        Task {
            await action()
            isSending = false
        }
    }

    // MARK: - Row Header

    private var rowHeader: some View {
        HStack(spacing: 8) {
            // Urgency badge
            Text(question.urgency.rawValue.uppercased())
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(urgencyBorderColor.opacity(0.2))
                .foregroundColor(urgencyBorderColor)
                .overlay(
                    RoundedRectangle(cornerRadius: 2)
                        .stroke(urgencyBorderColor, lineWidth: 1)
                )

            // Agent name
            CRTText(question.agentId.uppercased(),
                    style: .caption, glowIntensity: .subtle)

            Spacer()

            // Category chip
            if let category = question.category {
                Text(category.displayName)
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .background(theme.primary.opacity(0.1))
                    .foregroundColor(theme.primary.opacity(0.7))
                    .overlay(
                        RoundedRectangle(cornerRadius: 2)
                            .stroke(theme.primary.opacity(0.4), lineWidth: 1)
                    )
            }

            // Age
            CRTText(question.waitingTime(), style: .caption, glowIntensity: .none, color: theme.dim)
        }
    }

    // MARK: - Body

    private var bodyText: some View {
        MarkdownTextView(question.body, fontSize: 16)
            .foregroundColor(theme.primary)
            .textSelection(.enabled)
    }

    // MARK: - Context (expandable)

    @ViewBuilder
    private var contextBlock: some View {
        if let context = question.context, !context.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Button {
                    isContextExpanded.toggle()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: isContextExpanded ? "chevron.down" : "chevron.right")
                            .font(.system(size: 10))
                            .foregroundColor(theme.dim)
                        CRTText("CONTEXT",
                                style: .caption, glowIntensity: .none, color: theme.dim)
                    }
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if isContextExpanded {
                    MarkdownTextView(context, fontSize: 13)
                        .foregroundColor(theme.primary.opacity(0.8))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(8)
                        .background(theme.background.screen)
                        .overlay(
                            RoundedRectangle(cornerRadius: 2)
                                .stroke(theme.primary.opacity(0.2), lineWidth: 1)
                        )
                }
            }
        }
    }

    // MARK: - Suggested Options (quick-pick)

    @ViewBuilder
    private var suggestedOptions: some View {
        if let options = question.suggestedOptions, !options.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                CRTText("QUICK PICK:", style: .caption, glowIntensity: .none, color: theme.dim)
                FlowLayout(spacing: 8) {
                    ForEach(options, id: \.self) { option in
                        Button {
                            send { await onAnswer(nil, option) }
                        } label: {
                            Text(option)
                                .font(.system(size: 14, weight: .medium, design: .monospaced))
                                // Allow text to wrap to multiple lines when FlowLayout
                                // constrains chip width to the container (adj-181.24).
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 9)
                                .background(theme.primary.opacity(0.15))
                                .foregroundColor(theme.primary)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 2)
                                        .stroke(theme.primary.opacity(0.6), lineWidth: 1)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    // MARK: - Free-text Answer

    private var freeTextAnswer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("TYPE ANSWER...", text: $answerText, axis: .vertical)
                .lineLimit(1...8)
                .focused($isWriting)
                .font(.system(size: 14, design: .monospaced))
                .foregroundColor(theme.primary)
                .tint(theme.primary)
                .padding(.horizontal, 10)
                .padding(.vertical, 9)
                .background(theme.background.screen)
                .overlay(
                    RoundedRectangle(cornerRadius: 2)
                        .stroke(theme.primary.opacity(0.4), lineWidth: 1)
                )

            Button("SEND") {
                let body = answerText.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !body.isEmpty else { return }
                send { await onAnswer(body, nil) }
            }
            .font(.system(size: 14, weight: .bold, design: .monospaced))
            .foregroundColor(theme.primary)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .overlay(
                RoundedRectangle(cornerRadius: 2)
                    .stroke(theme.primary, lineWidth: 1)
            )
            .disabled(answerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    // MARK: - Action Row (dismiss)

    /// On the other side than SEND, and with a question of its own: there is no way back.
    private var actionRow: some View {
        Button("DISMISS") { isAskingToDismiss = true }
            .font(.system(size: 12, weight: .medium, design: .monospaced))
            .foregroundColor(theme.dim)
            .padding(.vertical, 6)
            .contentShape(Rectangle())
            .confirmationDialog(
                "Dismiss this question?",
                isPresented: $isAskingToDismiss,
                titleVisibility: .visible
            ) {
                Button("Dismiss", role: .destructive) { send(onDismiss) }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("\(question.agentId) won't get an answer.")
            }
    }

    // MARK: - Computed

    private var urgencyBorderColor: Color {
        switch question.urgency {
        case .blocking: return .red
        case .high:     return .orange
        case .normal:   return Color(red: 0, green: 0.67, blue: 0)  // --pipboy-green-dim
        case .low:      return Color(red: 0, green: 0.67, blue: 0).opacity(0.5)
        }
    }
}

// MARK: - FilterChip

/// Toggleable filter pill for the filter bar.
private struct FilterChip: View {
    @Environment(\.crtTheme) private var theme
    let label: String
    let isActive: Bool
    let color: Color
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 11, weight: .medium, design: .monospaced))
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(isActive ? color.opacity(0.2) : Color.clear)
                .foregroundColor(isActive ? color : color.opacity(0.5))
                .overlay(
                    RoundedRectangle(cornerRadius: 2)
                        .stroke(isActive ? color : color.opacity(0.3), lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
    }
}

// MARK: - FlowLayout

/// A simple left-to-right wrapping layout for suggested-option chips.
///
/// Items are sized against the available container width (never unbounded) so that
/// a long chip wraps its text instead of inflating the card past the screen edge.
private struct FlowLayout: Layout {
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        // Guard against nil / infinite proposals — use a large but finite fallback only
        // when the parent genuinely provides no width constraint (e.g. inside a ScrollView
        // that has unbounded width). On screen this will always be a finite screen width.
        let availableWidth = (proposal.width.map { $0.isFinite ? $0 : 390 }) ?? 390
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var maxWidth: CGFloat = 0

        for subview in subviews {
            // Clamp to available width so text wraps within the chip rather than overflowing.
            let size = subview.sizeThatFits(ProposedViewSize(width: availableWidth, height: nil))
            let itemWidth = min(size.width, availableWidth)
            if x + itemWidth > availableWidth && x > 0 {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            x += itemWidth + spacing
            rowHeight = max(rowHeight, size.height)
            maxWidth = max(maxWidth, x)
        }
        // Never report a width wider than what was proposed.
        return CGSize(width: min(maxWidth, availableWidth), height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let availableWidth = bounds.width.isFinite ? bounds.width : 390
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0

        for subview in subviews {
            // Clamp to available width so chips never overflow the card boundary.
            let size = subview.sizeThatFits(ProposedViewSize(width: availableWidth, height: nil))
            let itemWidth = min(size.width, availableWidth)
            if x + itemWidth > bounds.maxX && x > bounds.minX {
                x = bounds.minX
                y += rowHeight + spacing
                rowHeight = 0
            }
            subview.place(
                at: CGPoint(x: x, y: y),
                proposal: ProposedViewSize(width: itemWidth, height: size.height)
            )
            x += itemWidth + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}

// MARK: - QuestionCategory + Display

private extension QuestionCategory {
    var displayName: String {
        switch self {
        case .decision:       return "DECISION"
        case .clarification:  return "CLARIFY"
        case .approval:       return "APPROVAL"
        case .actionRequired: return "ACTION"
        case .other:          return "OTHER"
        }
    }
}
