import Foundation
import AdjutantKit

/// The latest chat messages of each agent, so a conversation shows up at once while the
/// current messages load. Survives a relaunch.
@MainActor
final class ResponseCache {

    static let shared = ResponseCache()

    private var chatMessagesByAgent: [String: [PersistentMessage]] = [:]

    /// The app uses `shared`; tests make their own.
    init() {}

    func chatMessages(forAgent agentId: String) -> [PersistentMessage] {
        chatMessagesByAgent[agentId] ?? []
    }

    func updateChatMessages(_ messages: [PersistentMessage], forAgent agentId: String) {
        chatMessagesByAgent[agentId] = messages
        persistChatMessages(messages, forAgent: agentId)
    }

    /// Forgets everything, also what earlier launches kept.
    func clear() {
        persistDebounceTasks.values.forEach { $0.cancel() }
        persistDebounceTasks = [:]
        lastPersistTime = [:]
        chatMessagesByAgent = [:]
        UserDefaults.standard.removeObject(forKey: Self.storageKey)
    }

    // MARK: - Persistence

    private static let storageKey = "cachedAgentChatMessages"
    private static let maxPersistedMessagesPerAgent = 30
    private static let persistDebounceInterval: TimeInterval = 5.0

    private var persistDebounceTasks: [String: Task<Void, Never>] = [:]
    private var lastPersistTime: [String: Date] = [:]

    private func persistChatMessages(_ messages: [PersistentMessage], forAgent agentId: String) {
        let lastTime = lastPersistTime[agentId] ?? .distantPast
        if Date().timeIntervalSince(lastTime) >= Self.persistDebounceInterval {
            persistNow(messages, forAgent: agentId)
            return
        }

        persistDebounceTasks[agentId]?.cancel()
        persistDebounceTasks[agentId] = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(Self.persistDebounceInterval * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.persistNow(messages, forAgent: agentId)
        }
    }

    private func persistNow(_ messages: [PersistentMessage], forAgent agentId: String) {
        lastPersistTime[agentId] = Date()

        var persisted = UserDefaults.standard.data(forKey: Self.storageKey).flatMap(Self.decode) ?? [:]
        persisted[agentId] = Array(messages.suffix(Self.maxPersistedMessagesPerAgent))
        if let data = try? JSONEncoder().encode(persisted) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
    }

    /// Loads what earlier launches kept. Decodes off the main thread, because this runs
    /// while the app starts.
    func loadPersistedChatMessages() async {
        guard chatMessagesByAgent.isEmpty,
              let data = UserDefaults.standard.data(forKey: Self.storageKey) else { return }
        let persisted = await Task.detached(priority: .userInitiated) { Self.decode(data) }.value
        // Messages that arrived meanwhile are newer.
        chatMessagesByAgent.merge(persisted ?? [:]) { current, _ in current }
    }

    nonisolated private static func decode(_ data: Data) -> [String: [PersistentMessage]]? {
        try? JSONDecoder().decode([String: [PersistentMessage]].self, from: data)
    }
}
