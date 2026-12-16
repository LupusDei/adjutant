import SwiftUI
import AdjutantKit

/// The pages that agents made, from all projects: to open, share, save and delete.
struct ArtifactsView: View {
    @Environment(\.crtTheme) private var theme
    @StateObject private var viewModel: ArtifactsViewModel
    @State private var shared: URL?
    @State private var toDelete: Artifact?

    init() {
        _viewModel = StateObject(wrappedValue: ArtifactsViewModel(apiClient: AppState.shared.apiClient))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: CRTTheme.Spacing.md) {
                if viewModel.isLoading && viewModel.artifacts.isEmpty {
                    loadingState
                } else if let error = viewModel.errorMessage, viewModel.artifacts.isEmpty {
                    errorState(error)
                } else if viewModel.isEmpty {
                    emptyState
                } else {
                    ForEach(viewModel.artifacts) { artifact in
                        ArtifactRow(
                            artifact: artifact,
                            shareURL: viewModel.shareURL(for: artifact),
                            isChanging: viewModel.changingId == artifact.id,
                            onView: {
                                Task<Void, Never> { await viewModel.openDocument(for: artifact) }
                            },
                            onTogglePublish: {
                                Task<Void, Never> { await viewModel.togglePublished(artifact) }
                            },
                            onShare: { shared = viewModel.shareURL(for: artifact) },
                            onSave: {
                                Task<Void, Never> { shared = await viewModel.file(for: artifact) }
                            },
                            onDelete: { toDelete = artifact }
                        )
                        .disabled(viewModel.isWorking)
                    }
                }
            }
            .padding(.vertical, CRTTheme.Spacing.md)
            .padding(.horizontal, CRTTheme.Spacing.md)
        }
        .safeAreaInset(edge: .bottom) {
            if let error = viewModel.errorMessage, !viewModel.isEmpty, viewModel.selectedArtifact == nil {
                ErrorBanner(message: error, onDismiss: viewModel.clearError)
                    .padding(CRTTheme.Spacing.sm)
                    .background(theme.background.screen)
            }
        }
        .background(theme.background.screen)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .enableSwipeBack()
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) { CRTBackButton() }
            ToolbarItem(placement: .principal) {
                CRTText("ARTIFACTS", style: .subheader, glowIntensity: .subtle)
            }
        }
        .task {
            if viewModel.artifacts.isEmpty { await viewModel.load() }
        }
        .pullToRefresh { await viewModel.load() }
        .sheet(item: $viewModel.selectedArtifact, onDismiss: viewModel.closeDocument) { artifact in
            ArtifactViewerScreen(artifact: artifact, viewModel: viewModel)
        }
        .shareSheet(for: $shared)
        .alert(
            toDelete.map { "Delete “\($0.title)”?" } ?? "",
            isPresented: Binding { toDelete != nil } set: { if !$0 { toDelete = nil } },
            presenting: toDelete
        ) { artifact in
            Button("Delete for good", role: .destructive) {
                Task<Void, Never> { await viewModel.delete(artifact) }
            }
            Button("Keep it", role: .cancel) {}
        } message: { artifact in
            Text(artifact.isPublished ? "Its link stops working. This can’t be undone." : "This can’t be undone.")
        }
    }

    private var loadingState: some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            ProgressView().tint(theme.primary)
            CRTText("LOADING…", style: .caption, color: theme.dim)
        }
        .frame(maxWidth: .infinity, minHeight: 160)
    }

    private var emptyState: some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            Image(systemName: "doc.richtext")
                .font(.system(size: 32))
                .foregroundColor(theme.dim)
            CRTText("NO ARTIFACTS", style: .subheader)
            CRTText(
                "Pages that agents make for you appear here.",
                style: .caption,
                color: theme.dim
            )
            .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, minHeight: 200)
        .padding(CRTTheme.Spacing.lg)
    }

    private func errorState(_ message: String) -> some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 28))
                .foregroundColor(CRTTheme.State.error)
            CRTText("FAILED TO LOAD", style: .subheader)
            CRTText(message, style: .caption, color: theme.dim)
                .multilineTextAlignment(.center)
            CRTButton("RETRY", variant: .secondary, size: .medium) {
                Task<Void, Never> { await viewModel.load() }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 200)
        .padding(CRTTheme.Spacing.lg)
    }
}

// MARK: - Artifact Row

private struct ArtifactRow: View {
    @Environment(\.crtTheme) private var theme

    let artifact: Artifact
    let shareURL: URL?
    let isChanging: Bool
    let onView: () -> Void
    let onTogglePublish: () -> Void
    let onShare: () -> Void
    let onSave: () -> Void
    let onDelete: () -> Void

    var body: some View {
        CRTCard {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                HStack(alignment: .top, spacing: CRTTheme.Spacing.sm) {
                    VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                        CRTText(artifact.title, style: .body, glowIntensity: .subtle)
                            .fixedSize(horizontal: false, vertical: true)
                        CRTText(artifact.relativeDate, style: .caption, color: theme.dim)
                    }
                    Spacer()
                    visibilityBadge
                }

                HStack(spacing: CRTTheme.Spacing.sm) {
                    CRTButton("VIEW", variant: .secondary, size: .small, action: onView)

                    CRTButton(
                        artifact.isPublished ? "UNPUBLISH" : "PUBLISH",
                        variant: artifact.isPublished ? .danger : .primary,
                        size: .small,
                        isLoading: isChanging,
                        action: onTogglePublish
                    )

                    Spacer()
                }

                HStack(spacing: CRTTheme.Spacing.sm) {
                    CRTButton("SAVE", variant: .secondary, size: .small, action: onSave)

                    if shareURL != nil {
                        CRTButton("SHARE", variant: .secondary, size: .small, action: onShare)
                    }

                    Spacer()

                    CRTButton("DELETE", variant: .danger, size: .small, action: onDelete)
                }

                if let url = shareURL {
                    CRTText(url.absoluteString, style: .mono, color: theme.dim)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                }
            }
        }
    }

    private var visibilityBadge: some View {
        let isPublic = artifact.isPublished
        let color = isPublic ? CRTTheme.State.success : theme.dim
        return HStack(spacing: CRTTheme.Spacing.xxs) {
            Circle().fill(color).frame(width: 7, height: 7)
            CRTText(isPublic ? "PUBLIC" : "PRIVATE", style: .caption, color: color)
        }
    }
}

// MARK: - Viewer Screen

private struct ArtifactViewerScreen: View {
    @Environment(\.crtTheme) private var theme

    let artifact: Artifact
    @ObservedObject var viewModel: ArtifactsViewModel

    @State private var saved: URL?
    @State private var isRendering = false
    @State private var renderError: String?

    var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()

                if let html = viewModel.documentHTML {
                    AgentPage(html: html, runsScripts: true, isLoading: $isRendering, loadError: $renderError)
                        .ignoresSafeArea(edges: .bottom)
                        .opacity(isRendering ? 0 : 1)
                    if isRendering { overlay("RENDERING…") }
                    if let renderError { errorOverlay(renderError) }
                } else if viewModel.isLoadingDocument {
                    overlay("LOADING…")
                } else if let docError = viewModel.documentError {
                    errorOverlay(docError)
                }
            }
            .navigationTitle(artifact.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("DONE") { viewModel.closeDocument() }
                        .foregroundColor(theme.primary)
                }
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        Task<Void, Never> { saved = await viewModel.file(for: artifact) }
                    } label: {
                        Image(systemName: "square.and.arrow.down")
                    }
                    .accessibilityLabel("Save")
                    .foregroundColor(theme.primary)
                    .disabled(viewModel.documentHTML == nil)
                }
            }
            .shareSheet(for: $saved)
        }
    }

    private func overlay(_ text: String) -> some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            ProgressView().tint(theme.primary)
            Text(text)
                .font(.system(.caption, design: .monospaced))
                .foregroundColor(theme.dim)
        }
    }

    private func errorOverlay(_ message: String) -> some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 28))
                .foregroundColor(.red)
            Text(message)
                .font(.system(.caption, design: .monospaced))
                .foregroundColor(theme.dim)
                .multilineTextAlignment(.center)
        }
        .padding(CRTTheme.Spacing.lg)
    }
}

// MARK: - Preview

#Preview("Artifacts") {
    NavigationStack {
        ArtifactsView()
    }
}
