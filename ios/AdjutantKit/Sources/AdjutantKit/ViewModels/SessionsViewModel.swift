import Combine
import Foundation

/// The Claude Code sessions that report to Adjutant, latest activity first.
///
/// What their hooks report arrives over the WebSocket and is taken as it is (`apply`). The list is
/// loaded again whenever the connection comes back, because what happened in between is lost, and
/// because a session whose process ended without a word is only noticed when the list is asked for.
@MainActor
public final class SessionsViewModel: ObservableObject {
    /// Every session the server knows of, open or ended today, latest activity first.
    @Published public private(set) var sessions: [ClaudeSession] = []
    /// True until the first answer.
    @Published public private(set) var isLoading = true
    /// Why the latest load failed. What was showing stays.
    @Published public private(set) var loadError: String?

    public var open: [ClaudeSession] { sessions.filter(\.isOpen) }
    public var ended: [ClaudeSession] { sessions.filter { !$0.isOpen } }

    /// Asked for each time, because the app replaces its client when you switch servers.
    private let apiClient: () -> APIClient
    /// Changes that came while a load was on its way, so that its older answer can't undo them.
    private var changedDuringLoad: [ClaudeSession]?

    public init(apiClient: @escaping () -> APIClient) {
        self.apiClient = apiClient
    }

    public func load() async {
        changedDuringLoad = []
        defer { changedDuringLoad = nil }
        do {
            var loaded = try await apiClient().getSessions()
            for change in changedDuringLoad ?? [] {
                loaded = Self.taking(change, into: loaded)
            }
            sessions = Self.ordered(loaded)
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
        isLoading = false
    }

    /// A session as the WebSocket reports it after a change.
    public func apply(_ change: ClaudeSession) {
        changedDuringLoad?.append(change)
        sessions = Self.ordered(Self.taking(change, into: sessions))
    }

    private static func taking(_ change: ClaudeSession, into list: [ClaudeSession]) -> [ClaudeSession] {
        if let known = list.first(where: { $0.id == change.id }), known.isNewer(than: change) { return list }
        return [change] + list.filter { $0.id != change.id }
    }

    private static func ordered(_ list: [ClaudeSession]) -> [ClaudeSession] {
        list.sorted { $0.isNewer(than: $1) }
    }
}
