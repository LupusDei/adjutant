import Foundation
import Combine
import AdjutantKit

/// ViewModel for the project detail view: the project, its Claude sessions, its style guide, and
/// unregistering it.
@MainActor
final class SwarmProjectDetailViewModel: BaseViewModel {
    // MARK: - Published Properties

    @Published private(set) var project: Project
    /// The Claude sessions in this project, latest activity first.
    @Published private(set) var sessions: [ClaudeSession] = []
    @Published private(set) var isDeletingProject = false
    @Published var showDeleteConfirmation = false

    // MARK: - Style Guide (adj-201 / US4)

    /// Primary brand color hex text bound to the editor input. Empty = "clear the guide".
    @Published var styleGuidePrimary = ""
    /// Optional secondary brand color hex text bound to the editor input. Empty = no secondary.
    @Published var styleGuideSecondary = ""
    /// True while a style-guide save is in flight.
    @Published private(set) var isSavingStyleGuide = false
    /// User-facing error from the last style-guide load/save, if any.
    @Published var styleGuideError: String?
    /// Transient confirmation that the last save succeeded; reset on the next load.
    @Published private(set) var styleGuideSaved = false

    // MARK: - Dependencies

    private let apiClient: APIClient

    // MARK: - Initialization

    init(project: Project, apiClient: APIClient? = nil) {
        self.project = project
        self.apiClient = apiClient ?? AppState.shared.apiClient
        super.init()
    }

    // MARK: - Data Loading

    override func refresh() async {
        await performAsyncAction(showLoading: sessions.isEmpty) {
            let allSessions = try await self.apiClient.getSessions()
            self.sessions = allSessions
                .filter { $0.projectId == self.project.id && $0.isOpen }
                .sorted { $0.isNewer(than: $1) }

            // Refresh the project itself
            if let updated = try? await self.apiClient.getProject(id: self.project.id) {
                self.project = updated
            }
        }
    }

    // MARK: - Actions

    /// Delete the project registration
    func deleteProject() async -> Bool {
        isDeletingProject = true
        defer { isDeletingProject = false }

        let result = await performAsync(showLoading: false) {
            try await self.apiClient.deleteProject(id: self.project.id)
        }
        return result?.deleted ?? false
    }

    // MARK: - Style Guide (adj-201 / US4)

    /// Hex-color regex mirroring the backend's single source of truth
    /// (`projects-service.ts`: `/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/`) for client-side
    /// validation parity. A `static let` so we compile it once.
    private static let hexColorRegex = try! NSRegularExpression(
        pattern: "^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$"
    )

    /// Validates a single hex color string against the backend's accepted forms
    /// (`#RGB` / `#RRGGBB`). Empty is NOT valid here — callers treat empty separately
    /// (empty primary = clear; empty secondary = omit).
    func isValidStyleGuideHex(_ value: String) -> Bool {
        let range = NSRange(value.startIndex..<value.endIndex, in: value)
        return Self.hexColorRegex.firstMatch(in: value, range: range) != nil
    }

    /// Whether the current editor state is saveable.
    ///
    /// - An empty primary is the "clear the guide" gesture — always allowed.
    /// - A non-empty primary MUST be valid hex.
    /// - A non-empty secondary MUST be valid hex (empty secondary is fine).
    var canSaveStyleGuide: Bool {
        let primary = styleGuidePrimary.trimmingCharacters(in: .whitespacesAndNewlines)
        let secondary = styleGuideSecondary.trimmingCharacters(in: .whitespacesAndNewlines)

        if primary.isEmpty {
            return true // clearing the guide
        }
        if !isValidStyleGuideHex(primary) {
            return false
        }
        if !secondary.isEmpty && !isValidStyleGuideHex(secondary) {
            return false
        }
        return true
    }

    /// Load the project's style guide into the editor fields. An unset guide (both
    /// nil) leaves the fields empty. Resets the transient `styleGuideSaved` flag.
    func loadStyleGuide() async {
        styleGuideSaved = false
        let result = await performAsync(showLoading: false) {
            try await self.apiClient.getProjectStyleGuide(projectId: self.project.id)
        }
        if let guide = result {
            self.styleGuidePrimary = guide.brandColorPrimary ?? ""
            self.styleGuideSecondary = guide.brandColorSecondary ?? ""
            self.styleGuideError = nil
        } else if let message = self.errorMessage {
            // performAsync routed a failure through handleError → mirror onto the
            // dedicated style-guide error so the section can surface it inline.
            self.styleGuideError = message
        }
    }

    /// Persist the current editor state via `PUT /style-guide`.
    ///
    /// Validates locally first (parity with the backend) so malformed hex never hits
    /// the network. An empty primary clears the guide server-side; an empty secondary
    /// is sent as `nil` (serialized to JSON null) to clear just the secondary. On
    /// success the fields are refreshed from the server's authoritative response.
    func saveStyleGuide() async {
        styleGuideSaved = false
        styleGuideError = nil

        let primary = styleGuidePrimary.trimmingCharacters(in: .whitespacesAndNewlines)
        let secondaryTrimmed = styleGuideSecondary.trimmingCharacters(in: .whitespacesAndNewlines)

        // Client-side validation parity — block bad hex before any network call.
        guard canSaveStyleGuide else {
            if !primary.isEmpty && !isValidStyleGuideHex(primary) {
                styleGuideError = "Invalid primary brand color (use hex like #00ff00)."
            } else {
                styleGuideError = "Invalid secondary brand color (use hex like #00ff00)."
            }
            return
        }

        let secondary: String? = secondaryTrimmed.isEmpty ? nil : secondaryTrimmed

        isSavingStyleGuide = true
        defer { isSavingStyleGuide = false }

        let result = await performAsync(showLoading: false) {
            try await self.apiClient.updateProjectStyleGuide(
                projectId: self.project.id,
                primary: primary,
                secondary: secondary
            )
        }

        if let guide = result {
            self.styleGuidePrimary = guide.brandColorPrimary ?? ""
            self.styleGuideSecondary = guide.brandColorSecondary ?? ""
            self.styleGuideSaved = true
            self.styleGuideError = nil
        } else {
            // Save failed — surface the routed error on the dedicated field.
            self.styleGuideError = self.errorMessage ?? "Failed to save style guide."
        }
    }

    // MARK: - Computed Properties

    var abbreviatedPath: String {
        let path = project.path
        if let homeRange = path.range(of: "/Users/") {
            let afterUsers = path[homeRange.upperBound...]
            if let slashIndex = afterUsers.firstIndex(of: "/") {
                return "~" + String(afterUsers[slashIndex...])
            }
        }
        return path
    }
}
