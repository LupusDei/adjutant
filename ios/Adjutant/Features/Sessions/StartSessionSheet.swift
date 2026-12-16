import AdjutantKit
import SwiftUI

/// Starts a Claude Code session on the Mac: in which project, as which persona, how it asks
/// permission, and whether it continues the persona's last conversation there. The session runs
/// with Remote Control on, so it shows in the Claude app too.
struct StartSessionSheet: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss
    @StateObject private var viewModel: StartSessionViewModel
    let onStarted: (ClaudeSession) -> Void

    init(viewModel: StartSessionViewModel? = nil, onStarted: @escaping (ClaudeSession) -> Void) {
        _viewModel = StateObject(wrappedValue: viewModel ?? StartSessionViewModel())
        self.onStarted = onStarted
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.md) {
                    if let blocker = viewModel.blocker {
                        problem(blocker)
                    }

                    field("PROJECT") {
                        Picker("Project", selection: $viewModel.projectId) {
                            ForEach(viewModel.projects) { project in
                                Text(project.name).tag(project.id)
                            }
                        }
                        .pickerStyle(.menu)
                        .tint(theme.primary)
                    }

                    field("PERSONA") {
                        choiceRow("NONE", detail: "A plain session, with no memories or chat", isChosen: viewModel.personaId == nil) {
                            viewModel.personaId = nil
                        }
                        ForEach(viewModel.personas) { persona in
                            choiceRow(
                                persona.name.uppercased(),
                                detail: persona.isInUse ? "In a session already" : persona.description,
                                isChosen: viewModel.personaId == persona.id
                            ) {
                                viewModel.personaId = persona.id
                            }
                            .disabled(persona.isInUse)
                            .opacity(persona.isInUse ? 0.5 : 1)
                        }
                    }

                    field("PERMISSION") {
                        ForEach(SessionPermissionMode.allCases) { mode in
                            modeRow(mode)
                        }
                    }

                    if let persona = viewModel.persona, let last = viewModel.lastConversation {
                        Toggle(isOn: $viewModel.resume) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Continue \(persona.name)'s last conversation")
                                    .font(CRTTheme.Typography.font(size: 12))
                                    .foregroundColor(theme.primary)
                                hint("In this project, \(ServerTime.age(of: last.at))")
                            }
                        }
                        .tint(theme.primary)
                    }

                    if let error = viewModel.error {
                        problem(error)
                    }
                }
                .padding(CRTTheme.Spacing.md)
            }
            .background(theme.background.screen)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    CRTText("START A SESSION", style: .subheader, glowIntensity: .medium)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(viewModel.isStarting)
                }
            }
            .safeAreaInset(edge: .bottom) { startButton }
            .overlay {
                if viewModel.isLoading && viewModel.options == nil {
                    LoadingIndicator(size: .large)
                }
            }
        }
        .tint(theme.primary)
        .interactiveDismissDisabled(viewModel.isStarting)
        .task { await viewModel.load() }
    }

    private var startButton: some View {
        CRTButton(
            viewModel.isStarting ? "STARTING… UP TO 30 SECONDS" : "START",
            variant: .primary,
            size: .large,
            isLoading: viewModel.isStarting
        ) {
            Task {
                if let session = await viewModel.start() {
                    onStarted(session)
                    dismiss()
                }
            }
        }
        .disabled(!viewModel.canStart)
        .frame(maxWidth: .infinity)
        .padding(CRTTheme.Spacing.md)
        .background(theme.background.screen)
    }

    private func modeRow(_ mode: SessionPermissionMode) -> some View {
        choiceRow(
            mode.label,
            detail: mode.explanation,
            isChosen: viewModel.mode == mode,
            color: mode == .bypass ? CRTTheme.State.warning : theme.primary
        ) {
            viewModel.mode = mode
        }
    }

    /// One choice of several, as a radio row. Rows rather than a menu, so every choice and what it
    /// means can be read at once.
    private func choiceRow(
        _ title: String,
        detail: String,
        isChosen: Bool,
        color: Color? = nil,
        choose: @escaping () -> Void
    ) -> some View {
        let color = color ?? theme.primary
        return Button(action: choose) {
            HStack(alignment: .top, spacing: CRTTheme.Spacing.sm) {
                Image(systemName: isChosen ? "largecircle.fill.circle" : "circle")
                    .font(.system(size: 14))
                    .foregroundColor(color)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(CRTTheme.Typography.font(size: 12, weight: .bold))
                        .tracking(CRTTheme.Typography.letterSpacing)
                        .foregroundColor(color)
                    if !detail.isEmpty {
                        Text(detail)
                            .font(CRTTheme.Typography.font(size: 11))
                            .foregroundColor(theme.dim)
                            .multilineTextAlignment(.leading)
                            .lineLimit(3)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(CRTTheme.Spacing.xs)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
    }

    private func field<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
            CRTText(title, style: .caption, glowIntensity: .subtle, color: theme.dim)
            content()
        }
    }

    private func hint(_ text: String) -> some View {
        Text(text)
            .font(CRTTheme.Typography.font(size: 11))
            .foregroundColor(theme.dim)
    }

    private func problem(_ text: String) -> some View {
        Text(text)
            .font(CRTTheme.Typography.font(size: 12))
            .foregroundColor(CRTTheme.State.error)
            .textSelection(.enabled)
            .padding(CRTTheme.Spacing.sm)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(CRTTheme.State.error.opacity(0.5), lineWidth: 1)
            )
    }
}

// MARK: - A session's persona

/// Gives a running session a persona, or takes it away. A persona brings its prompt, memories and
/// chat, and belongs to one open session at a time.
struct SessionPersonaSheet: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss

    let session: ClaudeSession
    let apiClient: () -> APIClient
    /// Gives the persona, or takes it away with nil. Nil when it worked, else why not.
    let onChoose: (String?) async -> String?

    @State private var personas: [SessionStartOptions.Persona] = []
    @State private var isLoading = true
    @State private var isSaving = false
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                if let problem {
                    Text(problem)
                        .font(CRTTheme.Typography.font(size: 12))
                        .foregroundColor(CRTTheme.State.error)
                        .listRowBackground(theme.background.panel)
                }

                if let current = session.persona {
                    Section {
                        Button(role: .destructive) {
                            choose(nil)
                        } label: {
                            Label("Remove \(current.name)", systemImage: "person.crop.circle.badge.minus")
                                .foregroundStyle(CRTTheme.State.error)
                        }
                    } footer: {
                        Text("The session gets its own name back.")
                    }
                    .listRowBackground(theme.background.panel)
                }

                Section {
                    ForEach(personas) { persona in
                        personaRow(persona)
                    }
                } header: {
                    Text(session.persona == nil ? "Give \(session.agentId) a persona" : "Give \(session.agentId) another persona")
                } footer: {
                    Text("A persona brings its prompt, its memories and its chat. Messages to it reach this session.")
                }
                .listRowBackground(theme.background.panel)
            }
            .scrollContentBackground(.hidden)
            .background(theme.background.screen)
            .disabled(isSaving)
            .overlay {
                if isLoading || isSaving { LoadingIndicator(size: .large) }
            }
            .toolbar {
                ToolbarItem(placement: .principal) {
                    CRTText("PERSONA", style: .subheader, glowIntensity: .medium)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .tint(theme.primary)
        .task { await load() }
    }

    private func personaRow(_ persona: SessionStartOptions.Persona) -> some View {
        let isCurrent = persona.id == session.persona?.id
        // In use by another session: a persona belongs to one open session at a time.
        let isTaken = persona.isInUse && persona.sessionId != session.id
        return Button {
            choose(persona.id)
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(isTaken ? "\(persona.name) (in a session)" : persona.name)
                        .font(CRTTheme.Typography.font(size: 13, weight: .bold))
                        .foregroundColor(isTaken ? theme.dim : theme.primary)
                    if !persona.description.isEmpty {
                        Text(persona.description)
                            .font(CRTTheme.Typography.font(size: 11))
                            .foregroundColor(theme.dim)
                            .lineLimit(2)
                    }
                }
                Spacer()
                if isCurrent {
                    Image(systemName: "checkmark").foregroundColor(theme.primary)
                }
            }
        }
        .disabled(isTaken || isCurrent)
    }

    private func load() async {
        defer { isLoading = false }
        do {
            personas = try await apiClient().getSessionStartOptions().personas
        } catch {
            problem = SessionProblem.message(for: error)
        }
    }

    private func choose(_ personaId: String?) {
        isSaving = true
        problem = nil
        Task {
            let failed = await onChoose(personaId)
            isSaving = false
            if let failed {
                problem = failed
            } else {
                dismiss()
            }
        }
    }
}
