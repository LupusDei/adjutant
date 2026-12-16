import AdjutantKit
import SwiftUI

/// "Waiting for your answer": what the sessions ask the user, at the top of the Sessions tab.
///
/// Claude Code shows its own dialog at the same time, at the Mac and in the Claude app, and the
/// first answer counts. A prompt answered there leaves this list by itself.
struct SessionPromptsSection: View {
    @Environment(\.crtTheme) private var theme
    @ObservedObject var viewModel: SessionPromptsViewModel
    let onOpenChat: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
            if let note = viewModel.note {
                PromptNote(text: note) { viewModel.clearNote() }
            }

            if !viewModel.prompts.isEmpty {
                HStack(spacing: CRTTheme.Spacing.xs) {
                    CRTText("WAITING FOR YOUR ANSWER", style: .caption, glowIntensity: .medium, color: CRTTheme.State.warning)
                    Text("\(viewModel.count)")
                        .font(CRTTheme.Typography.font(size: 10, weight: .bold))
                        .foregroundColor(theme.background.screen)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(CRTTheme.State.warning)
                        .cornerRadius(3)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(viewModel.count) waiting for your answer")

                ForEach(viewModel.prompts) { prompt in
                    SessionPromptCard(
                        prompt: prompt,
                        isAnswering: viewModel.answering.contains(prompt.id),
                        failure: viewModel.failures[prompt.id],
                        isFocused: viewModel.focusedPromptId == prompt.id,
                        onOpenChat: { onOpenChat(prompt.agentId) },
                        onAnswer: { answer in Task { await viewModel.answer(prompt, answer) } }
                    )
                    .id(prompt.id)
                }
            }
        }
    }
}

/// A short note that goes away by itself, such as on a prompt answered elsewhere.
private struct PromptNote: View {
    @Environment(\.crtTheme) private var theme
    let text: String
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: CRTTheme.Spacing.xs) {
            Image(systemName: "checkmark.circle")
                .font(.system(size: 12))
            Text(text)
                .font(CRTTheme.Typography.font(size: 11))
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .bold))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Dismiss")
        }
        .foregroundColor(theme.dim)
        .padding(CRTTheme.Spacing.sm)
        .overlay(
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .stroke(theme.dim.opacity(0.4), lineWidth: 1)
        )
        .task(id: text) {
            try? await Task.sleep(for: .seconds(6))
            if !Task.isCancelled { onDismiss() }
        }
    }
}

// MARK: - A prompt

/// One prompt: which session asks, in which project, and what it wants to do, with Allow, Deny
/// and Claude Code's own "always" suggestions; or a question with its options and a field for an
/// answer of one's own.
struct SessionPromptCard: View {
    @Environment(\.crtTheme) private var theme

    let prompt: SessionPrompt
    let isAnswering: Bool
    let failure: String?
    let isFocused: Bool
    let onOpenChat: () -> Void
    let onAnswer: (SessionPromptAnswer) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
            header

            Text(prompt.asks)
                .font(CRTTheme.Typography.font(size: 12))
                .foregroundColor(theme.primary)

            switch prompt.kind {
            case .question:
                QuestionPromptBody(prompt: prompt, isAnswering: isAnswering, onAnswer: onAnswer)
            default:
                permissionBody
            }

            if let failure {
                Text(failure)
                    .font(CRTTheme.Typography.font(size: 11))
                    .foregroundColor(CRTTheme.State.error)
                    .accessibilityLabel("Not answered: \(failure)")
            }
        }
        .padding(CRTTheme.Spacing.sm)
        .background(theme.background.panel.opacity(0.5))
        .overlay(
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .stroke(CRTTheme.State.warning.opacity(isFocused ? 1 : 0.5), lineWidth: isFocused ? 2 : 1)
        )
        .cornerRadius(CRTTheme.CornerRadius.sm)
        .disabled(isAnswering)
        .opacity(isAnswering ? 0.6 : 1)
    }

    private var header: some View {
        HStack(spacing: CRTTheme.Spacing.xs) {
            Text(prompt.kind == .question ? "QUESTION" : "PERMISSION")
                .font(CRTTheme.Typography.font(size: 9, weight: .bold))
                .tracking(0.5)
                .foregroundColor(CRTTheme.State.warning)
            Button(action: onOpenChat) {
                Text(prompt.agentId)
                    .font(CRTTheme.Typography.font(size: 12, weight: .bold))
                    .foregroundColor(theme.colorPalette?.color(for: prompt.agentId) ?? theme.primary)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the chat")
            if let project = prompt.projectName {
                Text(project.uppercased())
                    .font(CRTTheme.Typography.font(size: 8, weight: .bold))
                    .tracking(0.5)
                    .foregroundColor(theme.dim)
            }
            Spacer(minLength: 0)
            Text(ServerTime.age(of: prompt.createdAt))
                .font(CRTTheme.Typography.font(size: 10))
                .foregroundColor(theme.dim)
        }
    }

    @ViewBuilder
    private var permissionBody: some View {
        Text(prompt.summary)
            .font(.system(size: 12, design: .monospaced))
            .foregroundColor(theme.primary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(CRTTheme.Spacing.xs)
            .background(theme.dim.opacity(0.12))
            .overlay(Rectangle().frame(width: 2).foregroundColor(CRTTheme.State.warning), alignment: .leading)
            .textSelection(.enabled)
            .accessibilityLabel("Command: \(prompt.summary)")

        if let description = prompt.description {
            Text(description)
                .font(CRTTheme.Typography.font(size: 11))
                .foregroundColor(theme.dim)
        }

        HStack(spacing: CRTTheme.Spacing.sm) {
            PromptButton(title: "ALLOW", style: .allow) { onAnswer(.allow) }
            PromptButton(title: "DENY", style: .deny) { onAnswer(.deny()) }
        }
        ForEach(prompt.always, id: \.index) { choice in
            PromptButton(title: choice.label, style: .always) { onAnswer(.always(index: choice.index)) }
        }
    }
}

/// A question's options and a field for an answer of one's own. One question that takes one answer
/// is answered by choosing an option, as on the web.
private struct QuestionPromptBody: View {
    @Environment(\.crtTheme) private var theme
    let prompt: SessionPrompt
    let isAnswering: Bool
    let onAnswer: (SessionPromptAnswer) -> Void

    @State private var chosen: [String: [String]] = [:]
    @State private var own: [String: String] = [:]

    private var answersAtOnce: Bool {
        prompt.questions.count == 1 && !(prompt.questions.first?.multiSelect ?? true)
    }

    /// What goes for each question: a text of one's own wins over chosen options.
    private var answers: [String: [String]] {
        var answers: [String: [String]] = [:]
        for question in prompt.questions {
            let text = (own[question.question] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            answers[question.question] = text.isEmpty ? (chosen[question.question] ?? []) : [text]
        }
        return answers
    }

    private var isComplete: Bool {
        prompt.questions.allSatisfy { !(answers[$0.question] ?? []).isEmpty }
    }

    var body: some View {
        ForEach(prompt.questions, id: \.question) { question in
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
                HStack(spacing: CRTTheme.Spacing.xs) {
                    if let header = question.header {
                        Text(header.uppercased())
                            .font(CRTTheme.Typography.font(size: 9, weight: .bold))
                            .foregroundColor(theme.dim)
                    }
                    Text(question.question + (question.multiSelect ? " (pick any)" : ""))
                        .font(CRTTheme.Typography.font(size: 12, weight: .bold))
                        .foregroundColor(theme.primary)
                }
                ForEach(question.options, id: \.label) { option in
                    optionButton(option, of: question)
                }
                TextField("Or write your own answer", text: Binding(
                    get: { own[question.question] ?? "" },
                    set: { own[question.question] = $0 }
                ))
                .textFieldStyle(.plain)
                .font(.system(size: 12, design: .monospaced))
                .foregroundColor(theme.primary)
                .padding(CRTTheme.Spacing.xs)
                .background(theme.dim.opacity(0.1))
                .cornerRadius(CRTTheme.CornerRadius.sm)
                .submitLabel(.send)
                .onSubmit { if isComplete { onAnswer(.answering(prompt, with: answers)) } }
                .accessibilityLabel("Your own answer to: \(question.question)")
            }
        }

        HStack(spacing: CRTTheme.Spacing.sm) {
            if !answersAtOnce || isComplete {
                PromptButton(title: "SEND ANSWER", style: .allow) { onAnswer(.answering(prompt, with: answers)) }
                    .disabled(!isComplete)
                    .opacity(isComplete ? 1 : 0.5)
            }
            PromptButton(title: "SKIP", style: .deny) { onAnswer(.deny()) }
        }
    }

    private func optionButton(_ option: SessionPrompt.Option, of question: SessionPrompt.Question) -> some View {
        let isChosen = (chosen[question.question] ?? []).contains(option.label)
        return Button {
            if answersAtOnce {
                onAnswer(.answering(prompt, with: [question.question: [option.label]]))
            } else if question.multiSelect {
                var labels = chosen[question.question] ?? []
                if isChosen { labels.removeAll { $0 == option.label } } else { labels.append(option.label) }
                chosen[question.question] = labels
            } else {
                chosen[question.question] = [option.label]
            }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(option.label)
                    .font(CRTTheme.Typography.font(size: 12, weight: .bold))
                    .foregroundColor(theme.primary)
                if let description = option.description {
                    Text(description)
                        .font(CRTTheme.Typography.font(size: 10))
                        .foregroundColor(theme.dim)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(CRTTheme.Spacing.xs)
            .background(isChosen ? theme.primary.opacity(0.15) : Color.clear)
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(theme.primary.opacity(isChosen ? 0.8 : 0.3), lineWidth: 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
    }
}

/// The buttons of a prompt, in the colors of the web app's.
struct PromptButton: View {
    enum Style { case allow, deny, always }

    @Environment(\.crtTheme) private var theme
    let title: String
    let style: Style
    let action: () -> Void

    private var color: Color {
        switch style {
        case .allow: return theme.primary
        case .deny: return CRTTheme.State.error
        case .always: return theme.dim
        }
    }

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(CRTTheme.Typography.font(size: style == .always ? 10 : 12, weight: .bold))
                .tracking(style == .always ? 0 : CRTTheme.Typography.letterSpacing)
                .multilineTextAlignment(.leading)
                .foregroundColor(color)
                .frame(maxWidth: style == .always ? .infinity : nil, alignment: .leading)
                .padding(.horizontal, CRTTheme.Spacing.sm)
                .padding(.vertical, CRTTheme.Spacing.xs)
                .overlay(
                    RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                        .stroke(color.opacity(0.6), lineWidth: 1)
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
