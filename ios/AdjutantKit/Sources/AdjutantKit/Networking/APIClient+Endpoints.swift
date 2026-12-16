import Foundation

// MARK: - Status Endpoints

extension APIClient {
    /// Retrieves the current system status.
    ///
    /// - Returns: A ``SystemStatus`` containing workspace info, agents, and timestamp.
    /// - Throws: ``APIClientError`` if the request fails.
    public func getStatus() async throws -> SystemStatus {
        try await requestWithEnvelope(.get, path: "/status")
    }
}

// MARK: - Agents Endpoints

extension APIClient {
    /// Get all agents as CrewMember list
    public func getAgents() async throws -> [CrewMember] {
        try await requestWithEnvelope(.get, path: "/agents")
    }
}

// MARK: - Sessions Endpoints

extension APIClient {
    /// The Claude Code sessions that report to Adjutant: the open ones, and those that ended in
    /// the last day, latest activity first.
    public func getSessions() async throws -> [ClaudeSession] {
        try await requestWithEnvelope(.get, path: "/sessions")
    }

    /// One session.
    public func getSession(id: String) async throws -> ClaudeSession {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestWithEnvelope(.get, path: "/sessions/\(encodedId)")
    }
}

// MARK: - Projects Endpoints

extension APIClient {
    /// List all registered projects
    public func getProjects() async throws -> [Project] {
        try await requestWithEnvelope(.get, path: "/projects")
    }

    /// Get a single project by ID
    public func getProject(id: String) async throws -> Project {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestWithEnvelope(.get, path: "/projects/\(encodedId)")
    }

    /// Create a new project (from path, clone URL, or empty)
    public func createProject(_ request: CreateProjectRequest) async throws -> Project {
        try await requestWithEnvelope(.post, path: "/projects", body: request)
    }

    /// Delete a project registration (does not delete files)
    public func deleteProject(id: String) async throws -> DeleteProjectResponse {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestWithEnvelope(.delete, path: "/projects/\(encodedId)")
    }

    /// Discover local projects from the server's working directory
    public func discoverProjects() async throws -> DiscoverProjectsResponse {
        try await requestWithEnvelope(.post, path: "/projects/discover")
    }

    // MARK: - Style Guide (adj-201 / US4)

    /// Reads a project's proposal **style guide** (brand color).
    ///
    /// Maps to `GET /api/projects/:id/style-guide`.
    ///
    /// An unset guide is a VALID state — the server returns
    /// `{ brandColorPrimary: null, brandColorSecondary: null }`, decoded here as a
    /// ``ProjectStyleGuide`` with nil fields (NOT an error).
    ///
    /// - Parameter projectId: The project UUID.
    /// - Returns: The project's ``ProjectStyleGuide`` (fields may be nil when unset).
    /// - Throws: ``APIClientError`` if the request fails or the project is not found (404).
    public func getProjectStyleGuide(projectId: String) async throws -> ProjectStyleGuide {
        let encodedId = projectId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? projectId
        return try await requestWithEnvelope(.get, path: "/projects/\(encodedId)/style-guide")
    }

    /// Sets (or clears) a project's brand color.
    ///
    /// Maps to `PUT /api/projects/:id/style-guide` with body
    /// `{ "primary": String, "secondary": String? }`.
    ///
    /// Passing an empty `primary` clears the whole guide server-side; the returned
    /// guide then has both colors nil. Invalid hex → 400.
    ///
    /// - Parameters:
    ///   - projectId: The project UUID.
    ///   - primary: The primary brand color as a hex string (`#RGB` / `#RRGGBB`), or empty to clear.
    ///   - secondary: Optional secondary brand color (hex), or nil. Serialized as explicit JSON null when nil.
    /// - Returns: The updated ``ProjectStyleGuide``.
    /// - Throws: ``APIClientError`` if the request fails, the project is not found (404),
    ///   or the hex is invalid (400).
    public func updateProjectStyleGuide(
        projectId: String,
        primary: String,
        secondary: String?
    ) async throws -> ProjectStyleGuide {
        let encodedId = projectId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? projectId
        let request = SetProjectStyleGuideRequest(primary: primary, secondary: secondary)
        return try await requestWithEnvelope(.put, path: "/projects/\(encodedId)/style-guide", body: request)
    }
}

// MARK: - Overview Endpoints

extension APIClient {
    /// Agents, projects and unread messages across every project.
    public func getGlobalOverview() async throws -> GlobalOverviewResponse {
        return try await requestWithEnvelope(.get, path: "/overview")
    }

    /// Everything Mission Control draws: each project's tasks under way, what is still
    /// queued, its agents and status, plus totals.
    ///
    /// - Parameter projectIds: Only these projects. Nil or empty means all of them.
    /// - Returns: The decoded ``OverviewProjectsResponse`` from the standard envelope.
    /// - Throws: ``APIClientError`` if the request fails or the server returns an error envelope.
    public func getOverviewProjects(projectIds: [String]? = nil) async throws -> OverviewProjectsResponse {
        var queryItems: [URLQueryItem] = []
        if let projectIds, !projectIds.isEmpty {
            queryItems.append(URLQueryItem(name: "projectIds", value: projectIds.joined(separator: ",")))
        }
        return try await requestWithEnvelope(
            .get,
            path: "/overview/projects",
            queryItems: queryItems.isEmpty ? nil : queryItems
        )
    }
}

// MARK: - Voice Endpoints

extension APIClient {
    /// Check if voice service is available
    public func getVoiceStatus() async throws -> VoiceStatus {
        try await requestWithEnvelope(.get, path: "/voice/status")
    }

    /// Get global voice configuration
    public func getVoiceConfig() async throws -> VoiceConfigResponse {
        try await requestWithEnvelope(.get, path: "/voice/config")
    }

    /// Synthesize text to speech
    public func synthesizeSpeech(_ request: SynthesizeRequest) async throws -> SynthesizeResponse {
        try await requestWithEnvelope(
            .post,
            path: "/voice/synthesize",
            body: request,
            timeout: configuration.voiceTimeout
        )
    }

    /// Get cached audio file
    public func getAudioFile(filename: String) async throws -> Data {
        let encodedFilename = filename.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? filename
        let (data, _) = try await requestData(.get, path: "/voice/audio/\(encodedFilename)")
        return data
    }

    /// Transcribe audio to text
    public func transcribeAudio(_ audioData: Data, contentType: String = "audio/webm") async throws -> TranscriptionResponse {
        let (data, _) = try await requestData(
            .post,
            path: "/voice/transcribe",
            body: audioData,
            contentType: contentType,
            timeout: configuration.voiceTimeout
        )

        let envelope = try JSONDecoder().decode(ApiResponse<TranscriptionResponse>.self, from: data)
        guard envelope.success, let result = envelope.data else {
            if let error = envelope.error {
                throw APIClientError.serverError(error)
            }
            throw APIClientError.decodingError("Transcription failed without error")
        }
        return result
    }

    /// Get notification settings
    public func getNotificationSettings() async throws -> NotificationSettings {
        try await requestWithEnvelope(.get, path: "/voice/settings")
    }

    /// Update notification settings
    public func updateNotificationSettings(_ settings: NotificationSettings) async throws -> NotificationSettings {
        try await requestWithEnvelope(.put, path: "/voice/settings", body: settings)
    }

    /// Synthesize notification audio
    public func synthesizeNotification(_ request: NotificationRequest) async throws -> NotificationResponse {
        try await requestWithEnvelope(.post, path: "/voice/notification", body: request)
    }

    /// Get agent's voice configuration
    public func getAgentVoiceConfig(agentId: String) async throws -> AgentVoiceConfig {
        let encodedId = agentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? agentId
        return try await requestWithEnvelope(.get, path: "/voice/config/\(encodedId)")
    }

    /// Set agent's voice configuration
    public func setAgentVoiceConfig(agentId: String, config: AgentVoiceConfigUpdate) async throws -> AgentVoiceConfig {
        let encodedId = agentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? agentId
        return try await requestWithEnvelope(.put, path: "/voice/config/\(encodedId)", body: config)
    }

    /// Delete agent's custom voice configuration
    public func deleteAgentVoiceConfig(agentId: String) async throws -> SuccessResponse {
        let encodedId = agentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? agentId
        return try await requestWithEnvelope(.delete, path: "/voice/config/\(encodedId)")
    }

    /// List all agents with custom voice configurations
    public func getAgentVoiceConfigs() async throws -> [AgentVoiceConfig] {
        try await requestWithEnvelope(.get, path: "/voice/agents")
    }

    /// Get default voice configuration
    public func getDefaultVoiceConfig() async throws -> DefaultVoiceConfig {
        try await requestWithEnvelope(.get, path: "/voice/defaults")
    }

    /// Set default voice configuration
    public func setDefaultVoiceConfig(_ config: AgentVoiceConfigUpdate) async throws -> DefaultVoiceConfig {
        try await requestWithEnvelope(.put, path: "/voice/defaults", body: config)
    }
}

// MARK: - Project Files Endpoints

extension APIClient {
    /// List directory contents within a project
    public func listProjectFiles(projectId: String, path: String = "") async throws -> [DirectoryEntry] {
        let encodedId = projectId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? projectId
        var queryItems: [URLQueryItem] = []
        if !path.isEmpty {
            queryItems.append(URLQueryItem(name: "path", value: path))
        }
        return try await requestWithEnvelope(
            .get,
            path: "/projects/\(encodedId)/files",
            queryItems: queryItems.isEmpty ? nil : queryItems
        )
    }

    /// Read a file's content within a project
    public func readProjectFile(projectId: String, path: String) async throws -> FileContent {
        let encodedId = projectId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? projectId
        let queryItems = [URLQueryItem(name: "path", value: path)]
        return try await requestWithEnvelope(
            .get,
            path: "/projects/\(encodedId)/files/read",
            queryItems: queryItems
        )
    }
}
