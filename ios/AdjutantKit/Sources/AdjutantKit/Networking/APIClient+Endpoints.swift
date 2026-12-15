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

    /// Spawn a new agent session
    public func spawnAgent(projectPath: String? = nil, projectId: String? = nil, callsign: String? = nil, personaId: String? = nil) async throws -> SpawnAgentResponse {
        let request = SpawnAgentRequest(projectPath: projectPath, projectId: projectId, callsign: callsign, personaId: personaId)
        return try await requestWithEnvelope(.post, path: "/agents/spawn", body: request)
    }
}

// MARK: - Sessions Endpoints

extension APIClient {
    /// List all managed sessions
    public func getSessions() async throws -> [ManagedSession] {
        try await requestWithEnvelope(.get, path: "/sessions")
    }

    /// Get a single session by ID
    public func getSession(id: String) async throws -> ManagedSession {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestWithEnvelope(.get, path: "/sessions/\(encodedId)")
    }

    /// Create a new session
    public func createSession(_ request: CreateSessionRequest) async throws -> ManagedSession {
        try await requestWithEnvelope(.post, path: "/sessions", body: request)
    }

    /// Kill a session
    public func killSession(id: String) async throws -> KillSessionResponse {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestWithEnvelope(.delete, path: "/sessions/\(encodedId)")
    }

    /// Send text input to a session's terminal
    public func sendSessionInput(id: String, text: String) async throws -> SendSessionInputResponse {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let request = SendSessionInputRequest(text: text)
        return try await requestWithEnvelope(.post, path: "/sessions/\(encodedId)/input", body: request)
    }

    /// Trigger session discovery
    public func discoverSessions() async throws -> DiscoverSessionsResponse {
        try await requestWithEnvelope(.post, path: "/sessions/discover")
    }

    /// Get all StarCraft callsigns with availability status
    public func getCallsigns() async throws -> [Callsign] {
        try await requestWithEnvelope(.get, path: "/sessions/callsigns")
    }
}

// MARK: - Swarms Endpoints

extension APIClient {
    /// List all swarms
    public func getSwarms() async throws -> [SwarmInfo] {
        try await requestWithEnvelope(.get, path: "/swarms")
    }

    /// Get swarm status with live agent info
    public func getSwarm(id: String) async throws -> SwarmInfo {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestWithEnvelope(.get, path: "/swarms/\(encodedId)")
    }

    /// Create a new swarm
    public func createSwarm(_ request: CreateSwarmRequest) async throws -> SwarmInfo {
        try await requestWithEnvelope(.post, path: "/swarms", body: request)
    }

    /// Add an agent to a swarm
    public func addAgentToSwarm(id: String, name: String? = nil) async throws -> SwarmAgent {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let request = AddSwarmAgentRequest(name: name)
        return try await requestWithEnvelope(.post, path: "/swarms/\(encodedId)/agents", body: request)
    }

    /// Remove an agent from a swarm
    public func removeAgentFromSwarm(id: String, sessionId: String, removeWorktree: Bool = false) async throws -> RemoveAgentResponse {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let encodedSession = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        var queryItems: [URLQueryItem] = []
        if removeWorktree {
            queryItems.append(URLQueryItem(name: "removeWorktree", value: "true"))
        }
        return try await requestWithEnvelope(
            .delete,
            path: "/swarms/\(encodedId)/agents/\(encodedSession)",
            queryItems: queryItems.isEmpty ? nil : queryItems
        )
    }

    /// Get branch status for all agents in a swarm
    public func getSwarmBranches(id: String) async throws -> [BranchStatus] {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await requestWithEnvelope(.get, path: "/swarms/\(encodedId)/branches")
    }

    /// Merge an agent's branch back into main
    public func mergeSwarmBranch(id: String, branch: String) async throws -> MergeResult {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let request = MergeBranchRequest(branch: branch)
        return try await requestWithEnvelope(.post, path: "/swarms/\(encodedId)/merge", body: request)
    }

    /// Destroy a swarm
    public func destroySwarm(id: String, removeWorktrees: Bool = true) async throws -> DestroySwarmResponse {
        let encodedId = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        var queryItems: [URLQueryItem] = []
        if !removeWorktrees {
            queryItems.append(URLQueryItem(name: "removeWorktrees", value: "false"))
        }
        return try await requestWithEnvelope(
            .delete,
            path: "/swarms/\(encodedId)",
            queryItems: queryItems.isEmpty ? nil : queryItems
        )
    }
}

// MARK: - Permissions Endpoints

extension APIClient {
    /// Get current permission configuration
    public func getPermissionConfig() async throws -> PermissionConfigResponse {
        try await requestWithEnvelope(.get, path: "/permissions")
    }

    /// Update permission configuration
    public func updatePermissionConfig(_ update: PermissionConfigUpdate) async throws -> PermissionConfigResponse {
        try await requestWithEnvelope(.patch, path: "/permissions", body: update)
    }

    /// Get effective permission mode for a session
    public func getSessionPermissionMode(sessionId: String) async throws -> SessionPermissionMode {
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        return try await requestWithEnvelope(.get, path: "/permissions/\(encodedId)")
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

// MARK: - Auto-Develop Endpoints

extension APIClient {
    /// Update the auto-develop setting for a project.
    public func updateProjectAutoDevelop(projectId: String, autoDevelop: Bool, visionContext: String? = nil) async throws -> Project {
        let encodedId = projectId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? projectId
        let request = AutoDevelopUpdateRequest(autoDevelop: autoDevelop, visionContext: visionContext)
        return try await requestWithEnvelope(.patch, path: "/projects/\(encodedId)", body: request)
    }

    /// Get the auto-develop loop status for a project.
    public func getAutoDevelopStatus(projectId: String) async throws -> AutoDevelopStatus {
        let encodedId = projectId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? projectId
        return try await requestWithEnvelope(.get, path: "/projects/\(encodedId)/auto-develop")
    }
}

/// Request body for updating auto-develop settings.
public struct AutoDevelopUpdateRequest: Encodable {
    public let autoDevelop: Bool
    public let visionContext: String?

    public init(autoDevelop: Bool, visionContext: String? = nil) {
        self.autoDevelop = autoDevelop
        self.visionContext = visionContext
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
