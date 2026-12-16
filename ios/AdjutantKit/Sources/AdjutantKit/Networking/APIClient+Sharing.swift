import Foundation

extension APIClient {
    /// The link for other people, or nil while there is nothing to share.
    public nonisolated func shareURL(of proposal: Proposal) -> URL? {
        shareURL(proposal.publicUrl, folder: "p", token: proposal.isPublished ? proposal.shareToken : nil)
    }

    /// The link for other people, or nil while there is nothing to share.
    public nonisolated func shareURL(of artifact: Artifact) -> URL? {
        shareURL(artifact.publicUrl, folder: "a", token: artifact.isPublished ? artifact.shareToken : nil)
    }

    /// - Parameters:
    ///   - publicUrl: the link that the server sent. An older server doesn't send one for a page that is
    ///     published, but there the page is at the address that the app uses.
    ///   - token: nil while the page isn't published
    private nonisolated func shareURL(_ publicUrl: String?, folder: String, token: String?) -> URL? {
        guard let token else { return nil }
        if let publicUrl { return URL(string: publicUrl) }
        var address = URLComponents(url: configuration.baseURL, resolvingAgainstBaseURL: false)
        address?.path = "/\(folder)/\(token)"
        return address?.url
    }
}
