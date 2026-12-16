import AdjutantKit
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// What the page of an agent shows besides its tasks.
@MainActor
final class AgentDetailViewModel: BaseViewModel {
    enum Tab: String, CaseIterable, Identifiable {
        case info = "INFO"
        case persona = "PERSONA"
        case tasks = "TASKS"

        var id: String { rawValue }
    }

    @Published private(set) var member: CrewMember
    @Published var selectedTab: Tab = .info

    @Published private(set) var persona: Persona?
    @Published private(set) var personaPromptText: String?
    @Published private(set) var isLoadingPersona = false

    @Published var showTerminateConfirmation = false
    @Published private(set) var isTerminating = false
    /// The page closes then.
    @Published private(set) var didTerminate = false

    private let apiClient: APIClient
    private let dataSync: DataSyncService

    init(member: CrewMember, apiClient: APIClient? = nil, dataSync: DataSyncService? = nil) {
        self.member = member
        self.apiClient = apiClient ?? AppState.shared.apiClient
        self.dataSync = dataSync ?? .shared
        super.init()

        self.dataSync.$crew
            .compactMap { $0.first { $0.id == member.id } }
            .removeDuplicates()
            .sink { [weak self] in self?.member = $0 }
            .store(in: &cancellables)
    }

    override func onAppear() {
        dataSync.subscribeCrew()
    }

    override func onDisappear() {
        dataSync.unsubscribeCrew()
    }

    func loadPersona() async {
        isLoadingPersona = true
        defer { isLoadingPersona = false }

        do {
            guard let found = try await findPersona() else { return }
            persona = found
            personaPromptText = try await apiClient.getPersonaPrompt(id: found.id).prompt
        } catch APIClientError.serverError(let error) where error.code == ApiErrorCode.notFound.rawValue {
            // The agent has none.
        } catch {
            handleError(error)
        }
    }

    private func findPersona() async throws -> Persona? {
        if let id = member.personaId { return try await apiClient.getPersona(id: id) }
        return try await apiClient.getPersonas(includeCallsign: true)
            .first { $0.name.lowercased() == member.name.lowercased() }
    }

    func terminateAgent() async {
        guard let session = member.sessionId else { return }
        isTerminating = true
        defer { isTerminating = false }

        do {
            _ = try await apiClient.killSession(id: session)
            didTerminate = true
            #if canImport(UIKit)
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            #endif
        } catch {
            handleError(error)
        }
    }
}
