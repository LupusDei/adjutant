import SwiftUI
import AdjutantKit

/// The page that an agent designed for a proposal.
struct ProposalPageView: View {
    @Environment(\.crtTheme) private var theme
    @EnvironmentObject private var coordinator: AppCoordinator

    let proposalId: String
    private let apiClient: APIClient

    @State private var proposal: Proposal?
    @State private var isFetching = true
    @State private var fetchError: String?
    @State private var isRendering = false
    @State private var renderError: String?

    init(proposalId: String, apiClient: APIClient? = nil) {
        self.proposalId = proposalId
        self.apiClient = apiClient ?? AppState.shared.apiClient
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if let proposal {
                if let html = proposal.html, proposal.hasPage {
                    AgentPage(html: AgentPage.completed(html), isLoading: $isRendering, loadError: $renderError)
                        .ignoresSafeArea(edges: .bottom)
                        .opacity(isRendering ? 0 : 1)
                    if isRendering { overlay(text: "RENDERING…") }
                    if let renderError { errorState(message: renderError) }
                } else {
                    emptyState
                }
            } else if isFetching {
                overlay(text: "LOADING…")
            } else {
                errorState(message: fetchError ?? "The proposal couldn't be loaded.")
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .enableSwipeBack()
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                CRTBackButton { coordinator.pop() }
            }
            ToolbarItem(placement: .principal) {
                CRTText("PROPOSAL", style: .subheader, glowIntensity: .subtle)
            }
        }
        .task { await load() }
    }

    private func load() async {
        isFetching = true
        fetchError = nil
        do {
            proposal = try await apiClient.getProposal(id: proposalId)
        } catch {
            fetchError = error.localizedDescription
        }
        isFetching = false
    }

    private func overlay(text: String) -> some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            ProgressView()
                .tint(theme.primary)
            Text(text)
                .font(.system(.caption, design: .monospaced))
                .foregroundColor(theme.dim)
        }
        .padding(CRTTheme.Spacing.lg)
    }

    private var emptyState: some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            Image(systemName: "doc.plaintext")
                .font(.system(size: 32))
                .foregroundColor(theme.dim)
            Text("NO PAGE")
                .font(.system(.headline, design: .monospaced))
                .foregroundColor(theme.primary)
            Text("This proposal only has a description.")
                .font(.system(.caption, design: .monospaced))
                .foregroundColor(theme.dim)
                .multilineTextAlignment(.center)
        }
        .padding(CRTTheme.Spacing.lg)
    }

    private func errorState(message: String) -> some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 32))
                .foregroundColor(.red)
            Text("CAN'T SHOW THE PAGE")
                .font(.system(.headline, design: .monospaced))
                .foregroundColor(theme.primary)
            Text(message)
                .font(.system(.caption, design: .monospaced))
                .foregroundColor(theme.dim)
                .multilineTextAlignment(.center)
        }
        .padding(CRTTheme.Spacing.lg)
    }
}
