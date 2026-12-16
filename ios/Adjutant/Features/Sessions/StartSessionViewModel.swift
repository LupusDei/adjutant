import AdjutantKit
import Foundation

/// The Start session sheet: in which project, as which persona, how it asks permission, and
/// whether it continues the persona's last conversation there.
///
/// Starting waits until the session reported to Adjutant, which can take half a minute. When Claude
/// Code got stuck at a question it asks only once, the server ends the session and says what to
/// run, and the sheet shows that.
@MainActor
final class StartSessionViewModel: ObservableObject {
    @Published private(set) var projects: [Project] = []
    @Published private(set) var options: SessionStartOptions?
    @Published private(set) var isLoading = true
    @Published private(set) var isStarting = false
    /// Why the sheet couldn't load, or the session couldn't start, in plain words.
    @Published private(set) var error: String?

    @Published var projectId: String = ""
    /// Nil for no persona.
    @Published var personaId: String? {
        didSet { if personaId != oldValue { resume = true } }
    }
    @Published var mode: SessionPermissionMode = .ask
    /// Continue the persona's last conversation in the project, when it has one there.
    @Published var resume = true

    private let apiClient: () -> APIClient

    init(apiClient: (() -> APIClient)? = nil) {
        self.apiClient = apiClient ?? { AppState.shared.apiClient }
    }

    var personas: [SessionStartOptions.Persona] { options?.personas ?? [] }

    var persona: SessionStartOptions.Persona? {
        personas.first { $0.id == personaId }
    }

    /// The conversation that "continue" would pick up.
    var lastConversation: SessionStartOptions.Persona.Conversation? {
        persona?.lastConversation(in: projectId)
    }

    /// Why sessions can't be started at all right now, such as a Claude Code that isn't logged in.
    var blocker: String? {
        guard let options, !options.claude.ready else { return nil }
        return options.claude.problem ?? "Sessions can't be started on the Mac right now."
    }

    var canStart: Bool {
        !isLoading && !isStarting && blocker == nil && !projectId.isEmpty && !(persona?.isInUse ?? false)
    }

    func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let client = apiClient()
            async let loadedProjects = client.getProjects()
            async let loadedOptions = client.getSessionStartOptions()
            projects = try await loadedProjects
            options = try await loadedOptions
            if projectId.isEmpty || !projects.contains(where: { $0.id == projectId }) {
                projectId = projects.first?.id ?? ""
            }
            // A persona that went into another session meanwhile can't be picked any more.
            if persona?.isInUse ?? false { personaId = nil }
            error = nil
        } catch {
            self.error = SessionProblem.message(for: error)
        }
    }

    /// Start the session. Returns it once it reported, or nil, with `error` saying why not.
    func start() async -> ClaudeSession? {
        guard canStart else { return nil }
        isStarting = true
        error = nil
        defer { isStarting = false }
        do {
            let started = try await apiClient().startSession(StartSessionRequest(
                projectId: projectId,
                personaId: personaId,
                permissionMode: mode,
                resume: lastConversation != nil && resume
            ))
            return started.session
        } catch {
            self.error = SessionProblem.message(for: error)
            return nil
        }
    }
}
