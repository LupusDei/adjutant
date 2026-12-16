import Foundation

/// The messages of one conversation, the oldest first, as far back as they are loaded.
public struct MessageTimeline: Equatable, Sendable {
    public private(set) var messages: [PersistentMessage]
    /// Whether the server has older ones, as far as is known.
    public private(set) var hasOlder: Bool

    /// - Parameter messages: What was kept from an earlier visit.
    public init(_ messages: [PersistentMessage] = []) {
        self.messages = messages
        hasOlder = !messages.isEmpty
    }

    /// Takes over the latest messages from the server.
    ///
    /// Older ones stay if `page` follows on from them. If it doesn't, they go, because some
    /// in between are missing. Scrolling up then loads all of them.
    public mutating func update(with page: MessagesListResponse) {
        guard let first = page.items.first, let last = page.items.last else {
            self = MessageTimeline()
            return
        }

        let ids = Set(page.items.map(\.id))
        let cameInMeanwhile = messages.filter { !ids.contains($0.id) && $0.sentAt >= last.sentAt }

        if page.hasMore, let start = messages.firstIndex(where: { $0.id == first.id }), start > 0 {
            messages = messages[..<start] + page.items + cameInMeanwhile
        } else {
            messages = page.items + cameInMeanwhile
            hasOlder = page.hasMore
        }
    }

    /// Puts older messages in front. Does nothing if `oldest`, which they were requested for,
    /// isn't the oldest one any more.
    public mutating func prepend(_ page: MessagesListResponse, before oldest: PersistentMessage) {
        guard messages.first?.id == oldest.id else { return }
        messages = page.items + messages
        hasOlder = page.hasMore
    }

    /// Adds a message that came in live. Returns false if it is there already.
    @discardableResult
    public mutating func add(_ message: PersistentMessage) -> Bool {
        guard !messages.contains(where: { $0.id == message.id }) else { return false }
        let previous = messages.lastIndex { $0.sentAt <= message.sentAt }
        messages.insert(message, at: previous.map { $0 + 1 } ?? 0)
        return true
    }
}

private extension PersistentMessage {
    var sentAt: Date { date ?? .distantPast }
}
