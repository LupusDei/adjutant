import SwiftUI
import AdjutantKit

/// Detail view for a project: its info, its Claude sessions, its style guide and files.
/// Sessions are started in the Claude apps; tapping one opens the chat with its agent.
struct SwarmProjectDetailView: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss
    @StateObject private var viewModel: SwarmProjectDetailViewModel
    @EnvironmentObject private var coordinator: AppCoordinator

    init(project: Project) {
        _viewModel = StateObject(wrappedValue: SwarmProjectDetailViewModel(project: project))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: CRTTheme.Spacing.md) {
                projectHeaderCard
                sessionsCard
                styleGuideCard
                filesCard
                actionsCard
            }
            .padding(.horizontal, CRTTheme.Spacing.md)
            .padding(.vertical, CRTTheme.Spacing.md)
        }
        .background(theme.background.screen)
        .navigationTitle("")
        .toolbar {
            ToolbarItem(placement: .principal) {
                CRTText(viewModel.project.name.uppercased(), style: .subheader, glowIntensity: .medium)
            }
        }
        .pullToRefresh {
            await viewModel.refresh()
        }
        .onAppear {
            viewModel.onAppear()
            Task<Void, Never> { await viewModel.loadStyleGuide() }
        }
        .onDisappear {
            viewModel.onDisappear()
        }
        .alert("DELETE PROJECT", isPresented: $viewModel.showDeleteConfirmation) {
            Button("Delete", role: .destructive) {
                Task {
                    if await viewModel.deleteProject() {
                        dismiss()
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This will unregister the project. Source files will not be deleted.")
        }
    }

    // MARK: - Header Card

    private var projectHeaderCard: some View {
        CRTCard(style: .standard) {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                // Name and selected status
                HStack {
                    Image(systemName: "folder.fill")
                        .font(.system(size: 24, weight: .medium))
                        .foregroundColor(theme.primary)

                    VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxxs) {
                        CRTText(viewModel.project.name.uppercased(), style: .subheader, glowIntensity: .medium)
                        CRTText(viewModel.abbreviatedPath, style: .mono, glowIntensity: .subtle, color: theme.dim)
                            .lineLimit(1)
                    }

                    Spacer()

                    if AppState.shared.selectedProject?.id == viewModel.project.id {
                        BadgeView("SELECTED", style: .status(.success))
                    }
                }

                // Git remote
                if let remote = viewModel.project.gitRemote, !remote.isEmpty {
                    HStack(spacing: CRTTheme.Spacing.xs) {
                        Image(systemName: "arrow.triangle.branch")
                            .font(.system(size: 12))
                            .foregroundColor(theme.dim)
                        CRTText(remote, style: .mono, glowIntensity: .subtle, color: theme.dim)
                            .lineLimit(1)
                    }
                }

            }
        }
    }

    // MARK: - Style Guide Card (adj-201 / US4)

    /// Brand-color editor for the project's proposal style guide. v1 = a required
    /// primary + an optional secondary, both hex-validated for parity with the backend.
    /// Saving an empty primary clears the whole guide.
    private var styleGuideCard: some View {
        CRTCard(style: .standard) {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                HStack {
                    Image(systemName: "paintpalette")
                        .foregroundColor(theme.primary)
                    CRTText("STYLE GUIDE", style: .subheader)
                    Spacer()
                    if viewModel.isSavingStyleGuide {
                        LoadingIndicator(size: .small)
                    }
                }

                Divider()
                    .background(theme.dim.opacity(0.3))

                CRTText(
                    "BRAND COLOR FOR PROPOSAL PAGES. CLEAR PRIMARY TO REMOVE.",
                    style: .caption,
                    glowIntensity: .subtle,
                    color: theme.dim
                )

                // Primary (required when a guide is set)
                styleGuideColorRow(
                    label: "PRIMARY",
                    hex: $viewModel.styleGuidePrimary,
                    placeholder: "#00FF00"
                )

                // Secondary (optional)
                styleGuideColorRow(
                    label: "SECONDARY",
                    hex: $viewModel.styleGuideSecondary,
                    placeholder: "OPTIONAL — #003300"
                )

                if let error = viewModel.styleGuideError {
                    CRTText(error, style: .caption, glowIntensity: .subtle, color: CRTTheme.State.error)
                } else if viewModel.styleGuideSaved {
                    HStack(spacing: CRTTheme.Spacing.xxxs) {
                        Image(systemName: "checkmark.circle")
                            .font(.system(size: 12))
                            .foregroundColor(CRTTheme.State.success)
                        CRTText("SAVED", style: .caption, glowIntensity: .subtle, color: CRTTheme.State.success)
                    }
                }

                CRTButton(
                    "SAVE STYLE GUIDE",
                    variant: .secondary,
                    size: .medium,
                    isLoading: viewModel.isSavingStyleGuide
                ) {
                    Task<Void, Never> { await viewModel.saveStyleGuide() }
                }
                .disabled(!viewModel.canSaveStyleGuide || viewModel.isSavingStyleGuide)
            }
        }
    }

    /// A labeled hex input with a live color swatch. The swatch only renders when the
    /// current text is valid hex (defensive — never force-unwraps a parse).
    private func styleGuideColorRow(
        label: String,
        hex: Binding<String>,
        placeholder: String
    ) -> some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            CRTText(label, style: .caption, glowIntensity: .subtle, color: theme.dim)
                .frame(width: 84, alignment: .leading)

            CRTTextField(placeholder, text: hex)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)

            swatch(for: hex.wrappedValue)
        }
    }

    /// A 24x24 color swatch for a hex string, or an empty outlined placeholder when
    /// the value is missing/invalid.
    @ViewBuilder
    private func swatch(for hexValue: String) -> some View {
        let trimmed = hexValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if let color = Color(hexString: trimmed) {
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .fill(color)
                .frame(width: 24, height: 24)
                .overlay(
                    RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                        .stroke(theme.dim.opacity(0.4), lineWidth: 1)
                )
        } else {
            RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                .stroke(theme.dim.opacity(0.3), style: StrokeStyle(lineWidth: 1, dash: [2, 2]))
                .frame(width: 24, height: 24)
        }
    }

    // MARK: - Sessions Card

    private var sessionsCard: some View {
        CRTCard(style: .standard) {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                HStack {
                    Image(systemName: "terminal")
                        .foregroundColor(theme.primary)
                    CRTText("OPEN SESSIONS", style: .subheader)
                    Spacer()
                    CRTText("\(viewModel.sessions.count)", style: .caption, glowIntensity: .subtle, color: theme.dim)
                }

                Divider()
                    .background(theme.dim.opacity(0.3))

                if viewModel.sessions.isEmpty {
                    CRTText(
                        "NO OPEN SESSIONS. START CLAUDE CODE IN THIS PROJECT.",
                        style: .caption,
                        glowIntensity: .subtle,
                        color: theme.dim
                    )
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, CRTTheme.Spacing.sm)
                } else {
                    ForEach(viewModel.sessions) { session in
                        SessionRow(session: session) {
                            coordinator.pendingChatAgentId = session.agentId
                            coordinator.selectTab(.chat)
                        }
                    }
                }
            }
        }
    }

    // MARK: - Files Card

    private var filesCard: some View {
        CRTCard(style: .standard) {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                NavigationLink {
                    FileBrowserView(
                        projectId: viewModel.project.id,
                        projectName: viewModel.project.name
                    )
                } label: {
                    HStack {
                        Image(systemName: "folder")
                            .foregroundColor(theme.primary)
                        CRTText("FILES", style: .subheader)
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundColor(theme.dim)
                    }
                }
                .buttonStyle(.plain)

                Divider()
                    .background(theme.dim.opacity(0.3))

                CRTText(
                    "BROWSE PROJECT FILES AND SPECS",
                    style: .caption,
                    glowIntensity: .subtle,
                    color: theme.dim
                )
            }
        }
    }

    // MARK: - Actions Card

    private var actionsCard: some View {
        CRTCard(style: .minimal) {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                HStack {
                    Image(systemName: "bolt.fill")
                        .foregroundColor(theme.primary)
                    CRTText("ACTIONS", style: .subheader)
                }

                Divider()
                    .background(theme.dim.opacity(0.3))

                // Select as current project (if not already selected)
                if AppState.shared.selectedProject?.id != viewModel.project.id {
                    actionButton(
                        icon: "checkmark.circle",
                        label: "SELECT PROJECT",
                        isLoading: false
                    ) {
                        AppState.shared.selectedProject = viewModel.project
                    }

                    Divider()
                        .background(theme.dim.opacity(0.3))
                }

                // Delete button
                Button {
                    viewModel.showDeleteConfirmation = true
                } label: {
                    HStack {
                        if viewModel.isDeletingProject {
                            LoadingIndicator(size: .small)
                        } else {
                            Image(systemName: "trash")
                                .foregroundColor(CRTTheme.State.error)
                        }
                        CRTText("UNREGISTER PROJECT", style: .body, glowIntensity: .subtle, color: CRTTheme.State.error)
                        Spacer()
                    }
                    .padding(.vertical, CRTTheme.Spacing.xs)
                    .padding(.horizontal, CRTTheme.Spacing.sm)
                    .background(CRTTheme.State.error.opacity(0.1))
                    .cornerRadius(CRTTheme.CornerRadius.sm)
                    .overlay(
                        RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                            .stroke(CRTTheme.State.error.opacity(0.3), lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .disabled(viewModel.isDeletingProject)

                // Error banner
                if let error = viewModel.errorMessage {
                    ErrorBanner(
                        message: error,
                        onRetry: { Task { await viewModel.refresh() } },
                        onDismiss: { viewModel.clearError() }
                    )
                }
            }
        }
    }

    private func actionButton(
        icon: String,
        label: String,
        isLoading: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack {
                if isLoading {
                    LoadingIndicator(size: .small)
                } else {
                    Image(systemName: icon)
                        .foregroundColor(theme.primary)
                }
                CRTText(label, style: .body, glowIntensity: .medium)
                Spacer()
            }
            .padding(.vertical, CRTTheme.Spacing.xs)
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .background(theme.primary.opacity(0.1))
            .cornerRadius(CRTTheme.CornerRadius.sm)
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.sm)
                    .stroke(theme.primary.opacity(0.4), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .disabled(isLoading)
    }

}

// MARK: - Color(hexString:)

private extension Color {
    /// Failable initializer parsing `#RGB` / `#RRGGBB` hex strings. Returns nil for
    /// anything that isn't one of those two forms — used for the style-guide swatch so
    /// an invalid in-progress edit simply shows the empty placeholder rather than crashing.
    init?(hexString: String) {
        var hex = hexString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard hex.hasPrefix("#") else { return nil }
        hex.removeFirst()

        // Expand shorthand #RGB → #RRGGBB.
        if hex.count == 3 {
            hex = hex.map { "\($0)\($0)" }.joined()
        }
        guard hex.count == 6, let value = UInt32(hex, radix: 16) else { return nil }

        self.init(
            red: Double((value >> 16) & 0xFF) / 255.0,
            green: Double((value >> 8) & 0xFF) / 255.0,
            blue: Double(value & 0xFF) / 255.0
        )
    }
}

// MARK: - Preview

#Preview("SwarmProjectDetailView") {
    NavigationStack {
        SwarmProjectDetailView(
            project: Project(
                id: "proj-1",
                name: "adjutant",
                path: "/Users/dev/code/adjutant",
                gitRemote: "git@github.com:org/adjutant.git",
                mode: "swarm",
                sessions: ["sess-1", "sess-2"],
                createdAt: "2025-01-15T10:00:00Z"
            )
        )
        .environmentObject(AppCoordinator())
    }
}
