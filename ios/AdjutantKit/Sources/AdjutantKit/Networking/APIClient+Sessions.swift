import Foundation

// MARK: - Starting and stopping sessions, and personas

extension APIClient {
    /// Whether sessions can be started now, and the personas, with the session that has each.
    public func getSessionStartOptions() async throws -> SessionStartOptions {
        try await requestWithEnvelope(.get, path: "/sessions/start-options", timeout: 15)
    }

    /// Start a Claude Code session on the server's computer. The answer comes once the session
    /// reported, which can take half a minute; one that got stuck is ended, and the error's message
    /// says what to do.
    public func startSession(_ request: StartSessionRequest) async throws -> StartedSession {
        try await requestWithEnvelope(.post, path: "/sessions/start", body: request, timeout: 60)
    }

    /// End a session that Adjutant started. The session as it is now, if it is still known.
    @discardableResult
    public func stopSession(id: String) async throws -> ClaudeSession? {
        let answer: SessionAnswer<ClaudeSession?> = try await requestWithEnvelope(
            .post, path: "/sessions/\(Self.encoded(id))/stop", timeout: 15
        )
        return answer.session
    }

    /// Give a session a persona, or take it away with nil.
    public func setSessionPersona(sessionId: String, personaId: String?) async throws -> ClaudeSession {
        let answer: SessionAnswer<ClaudeSession> = try await requestWithEnvelope(
            .put, path: "/sessions/\(Self.encoded(sessionId))/persona", body: PersonaChoice(personaId: personaId)
        )
        return answer.session
    }

    private static func encoded(_ id: String) -> String {
        id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    }
}

private struct SessionAnswer<Session: Decodable>: Decodable {
    let session: Session
}

/// `personaId` goes as null to take the persona away.
private struct PersonaChoice: Encodable {
    let personaId: String?

    private enum CodingKeys: String, CodingKey { case personaId }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(personaId, forKey: .personaId)
    }
}

// MARK: - Permission prompts and questions

extension APIClient {
    /// The prompts that wait for an answer, oldest first.
    public func getSessionPrompts() async throws -> [SessionPrompt] {
        try await requestWithEnvelope(.get, path: "/prompts")
    }

    /// One prompt, also once it was settled.
    public func getSessionPrompt(id: String) async throws -> SessionPrompt {
        try await requestWithEnvelope(.get, path: "/prompts/\(Self.encoded(id))")
    }

    /// Answer a prompt. Refused with a 409 (`SessionProblem.isConflict`) when it was settled
    /// already, at the Mac or in the Claude app.
    @discardableResult
    public func answerSessionPrompt(id: String, _ answer: SessionPromptAnswer) async throws -> SessionPrompt {
        try await requestWithEnvelope(.post, path: "/prompts/\(Self.encoded(id))/answer", body: answer)
    }
}
