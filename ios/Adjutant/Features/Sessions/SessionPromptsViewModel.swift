import AdjutantKit
import Combine
import Foundation

/// The permission prompts and questions that the Claude sessions wait on, oldest first.
///
/// Kept for the whole app, because the Sessions tab shows how many wait. Each one that comes, is
/// answered or is settled elsewhere arrives over the WebSocket (`session_prompt`). The list is loaded
/// again whenever the connection comes back, and now and then, because a prompt can be settled
/// while the connection is down: Claude Code shows its own dialog too, and the first answer counts.
@MainActor
final class SessionPromptsViewModel: ObservableObject {
    /// The prompts that wait, oldest first.
    @Published private(set) var prompts: [SessionPrompt] = []
    /// Why the latest load failed. What was showing stays.
    @Published private(set) var loadError: String?
    /// The prompts whose answer is on its way.
    @Published private(set) var answering: Set<String> = []
    /// Why an answer didn't go through, by prompt.
    @Published private(set) var failures: [String: String] = [:]
    /// A short note on a prompt that left the list by itself, such as one answered elsewhere.
    @Published private(set) var note: String?
    /// The prompt a push or a link asked to show.
    @Published private(set) var focusedPromptId: String?

    var count: Int { prompts.count }

    /// Asked for each time, because the app replaces its client when you switch servers.
    private let apiClient: () -> APIClient
    private let live: LiveConnection
    private var events = Set<AnyCancellable>()
    /// Changes that came while a load was on its way, so that its older answer can't undo them.
    private var changedDuringLoad: [SessionPrompt]?

    init(apiClient: (() -> APIClient)? = nil, live: LiveConnection? = nil) {
        self.apiClient = apiClient ?? { AppState.shared.apiClient }
        self.live = live ?? LiveConnection()

        self.live.promptChange
            .sink { [weak self] in self?.apply($0) }
            .store(in: &events)
        // What happened while the connection was down is lost.
        self.live.$state
            .removeDuplicates()
            .filter { $0 == .connected }
            .sink { [weak self] _ in Task { await self?.load() } }
            .store(in: &events)
    }

    /// Listen for changes on the current server, and load what waits.
    func connect() {
        live.connect(to: apiClient().configuration)
    }

    /// After a switch to another server: nothing of the old one stays.
    func reconnect() {
        prompts = []
        failures = [:]
        answering = []
        note = nil
        live.disconnect()
        connect()
        Task { await load() }
    }

    func load() async {
        changedDuringLoad = []
        defer { changedDuringLoad = nil }
        do {
            var loaded = try await apiClient().getSessionPrompts()
            for change in changedDuringLoad ?? [] {
                loaded = Self.taking(change, into: loaded)
            }
            prompts = Self.ordered(loaded.filter(\.isPending))
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// A prompt as the WebSocket reports it: kept while it waits, dropped once it is settled.
    func apply(_ change: SessionPrompt) {
        changedDuringLoad?.append(change)
        prompts = Self.ordered(Self.taking(change, into: prompts))
        if !change.isPending {
            failures[change.id] = nil
        }
    }

    /// Answer a prompt. One that was settled elsewhere meanwhile just leaves, with a short note.
    func answer(_ prompt: SessionPrompt, _ answer: SessionPromptAnswer) async {
        guard !answering.contains(prompt.id) else { return }
        answering.insert(prompt.id)
        failures[prompt.id] = nil
        defer { answering.remove(prompt.id) }
        do {
            apply(try await apiClient().answerSessionPrompt(id: prompt.id, answer))
        } catch where SessionProblem.isConflict(error) {
            prompts.removeAll { $0.id == prompt.id }
            note = "\(prompt.agentId) got an answer elsewhere already."
        } catch {
            failures[prompt.id] = SessionProblem.message(for: error)
        }
    }

    /// Show the prompt that a push or a link named. One that isn't waiting any more is said to be
    /// settled, with how.
    func focus(on id: String) async {
        if !prompts.contains(where: { $0.id == id }) {
            await load()
        }
        if prompts.contains(where: { $0.id == id }) {
            focusedPromptId = id
            return
        }
        focusedPromptId = nil
        if let settled = try? await apiClient().getSessionPrompt(id: id), !settled.isPending {
            note = "\(settled.agentId)'s prompt was settled already: \(settled.outcome ?? "answered elsewhere")."
        }
    }

    func clearFocus() {
        focusedPromptId = nil
    }

    func clearNote() {
        note = nil
    }

    private static func taking(_ change: SessionPrompt, into list: [SessionPrompt]) -> [SessionPrompt] {
        let others = list.filter { $0.id != change.id }
        return change.isPending ? others + [change] : others
    }

    private static func ordered(_ list: [SessionPrompt]) -> [SessionPrompt] {
        list.sorted { $0.createdAt < $1.createdAt }
    }
}
