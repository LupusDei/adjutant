import Foundation
import Combine
import AdjutantKit

/// What the agents need from the user: questions to answer, and things only the user can do.
@MainActor
final class OpenQuestionsViewModel: BaseViewModel {
    // MARK: - Published State

    /// All currently-open questions, sorted blocking→high→normal→low, oldest-first.
    @Published private(set) var questions: [AgentQuestion] = []
    /// Whether the server has said which questions there are.
    @Published private(set) var hasLoaded = false

    // MARK: - Filter State

    /// When set, `filteredQuestions` only returns questions of this category.
    @Published var filterCategory: QuestionCategory?

    /// When set, `filteredQuestions` only returns questions from this agent.
    @Published var filterAgentId: String?

    /// When set, `filteredQuestions` only returns questions at this urgency.
    @Published var filterUrgency: QuestionUrgency?

    // MARK: - Dependencies

    private let apiClient: APIClient
    private let live: LiveConnection

    // MARK: - Init

    init(apiClient: APIClient? = nil, live: LiveConnection? = nil) {
        self.apiClient = apiClient ?? AppState.shared.apiClient
        self.live = live ?? LiveConnection()
        super.init()

        self.live.questionChange
            .merge(with: self.live.$state.filter { $0 == .connected }.map { _ in })
            .sink { [weak self] in self?.reload() }
            .store(in: &cancellables)
    }

    // MARK: - Lifecycle

    override func onAppear() {
        live.connect(to: apiClient.configuration)
        reload()
    }

    override func onDisappear() {
        live.disconnect()
    }

    private func reload() {
        Task { await loadQuestions() }
    }

    // MARK: - Data Loading

    /// Fetch open questions from the backend and replace the current list.
    ///
    /// Uses server default `status=open` (no status filter passed) so the
    /// backend's own sorting guarantee is primary; we re-sort locally for
    /// robustness (mirrors web hook behaviour).
    func loadQuestions() async {
        await performAsyncAction(showLoading: !hasLoaded) {
            self.questions = Self.sorted(try await self.apiClient.listQuestions())
            self.hasLoaded = true
        }
    }

    // MARK: - Computed

    /// The filtered subset of `questions`, respecting all active filters.
    /// Order is preserved from `questions` (already sorted).
    var filteredQuestions: [AgentQuestion] {
        questions.filter { q in
            if let cat = filterCategory, q.category != cat { return false }
            if let agent = filterAgentId, q.agentId != agent { return false }
            if let urg = filterUrgency, q.urgency != urg { return false }
            return true
        }
    }

    // MARK: - Answer

    /// Answer an open question with a chosen option and/or free-text body.
    ///
    /// On success the question is removed from `questions` optimistically
    /// (it is no longer open). On failure the question stays and `errorMessage`
    /// is set.
    ///
    /// - Parameters:
    ///   - questionId:   The question to answer.
    ///   - answerBody:   Optional free-text answer.
    ///   - chosenOption: Optional suggested option chosen by the General.
    func answer(
        questionId: String,
        answerBody: String? = nil,
        chosenOption: String? = nil
    ) async {
        await performAsyncAction(showLoading: false) {
            try await self.apiClient.answerQuestion(
                questionId: questionId,
                answerBody: answerBody,
                chosenOption: chosenOption
            )
            self.removeQuestion(id: questionId)
        }
    }

    // MARK: - Dismiss

    /// Dismiss an open question.
    ///
    /// On success the question is removed from `questions`. On failure
    /// the question stays and `errorMessage` is set.
    func dismiss(questionId: String) async {
        await performAsyncAction(showLoading: false) {
            try await self.apiClient.dismissQuestion(questionId: questionId)
            self.removeQuestion(id: questionId)
        }
    }

    // MARK: - Private Helpers

    private func removeQuestion(id: String) {
        questions.removeAll { $0.id == id }
    }

    /// Sort open questions: blocking first, then high, normal, low;
    /// within each tier, oldest (createdAt ascending) first.
    ///
    /// `createdAt` is a SQLite `datetime('now')` string (`"YYYY-MM-DD HH:MM:SS"`)
    /// that sorts lexicographically. String comparison is correct here because the
    /// format is zero-padded and ISO-like; no Date parse needed.
    private static func sorted(_ questions: [AgentQuestion]) -> [AgentQuestion] {
        questions.sorted { a, b in
            if a.urgencySortOrder != b.urgencySortOrder {
                return a.urgencySortOrder < b.urgencySortOrder
            }
            return a.createdAt < b.createdAt
        }
    }
}
