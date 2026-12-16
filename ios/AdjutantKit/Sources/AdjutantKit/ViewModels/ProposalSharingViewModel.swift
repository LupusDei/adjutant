import Foundation
import Combine

/// Observable view model owning the publish / unpublish / share state for a single
/// proposal (adj-200, Path D / US4).
///
/// Lives in AdjutantKit (not the app target) so that it can be tested without the app.
@MainActor
public final class ProposalSharingViewModel: ObservableObject {
    /// The current proposal (updated after publish / unpublish).
    @Published public private(set) var proposal: Proposal
    /// True while a publish/unpublish request is in flight.
    @Published public private(set) var isWorking: Bool = false
    /// Human-readable error message from the last failed operation, else nil.
    @Published public private(set) var errorMessage: String?

    private let apiClient: APIClient

    public init(proposal: Proposal, apiClient: APIClient) {
        self.proposal = proposal
        self.apiClient = apiClient
    }

    /// Whether the proposal is currently published.
    public var isPublished: Bool { proposal.isPublished }

    /// The link for other people, or nil while there is nothing to share.
    public var shareURL: URL? { apiClient.shareURL(of: proposal) }

    /// Publishes the proposal; on success flips `isPublished` and exposes `shareURL`.
    public func publish() async {
        guard !isWorking else { return }
        isWorking = true
        errorMessage = nil
        do {
            proposal = try await apiClient.publishProposal(id: proposal.id)
        } catch {
            errorMessage = Self.describe(error)
        }
        isWorking = false
    }

    /// Unpublishes the proposal; on success clears `shareURL` (token is retained server-side).
    public func unpublish() async {
        guard !isWorking else { return }
        isWorking = true
        errorMessage = nil
        do {
            proposal = try await apiClient.unpublishProposal(id: proposal.id)
        } catch {
            errorMessage = Self.describe(error)
        }
        isWorking = false
    }

    /// Toggles publish state based on the current value.
    public func togglePublished() async {
        if isPublished {
            await unpublish()
        } else {
            await publish()
        }
    }

    private static func describe(_ error: Error) -> String {
        if let apiError = error as? APIClientError {
            return apiError.localizedDescription
        }
        return error.localizedDescription
    }
}
