import AdjutantKit
import Combine
import UIKit

/// The direct chats with the agents. One of them is open.
///
/// What an agent writes comes in over the live connection. Without one, the server is asked every
/// 30 seconds. What the user writes goes over HTTP, which says whether it has arrived.
@MainActor
final class ChatViewModel: BaseViewModel {
    // MARK: - The open chat

    /// The agent, by id. Empty while there is none.
    @Published private(set) var selectedRecipient: String
    /// The oldest first. The user's messages that the server doesn't have yet are at the end.
    @Published private(set) var messages: [PersistentMessage] = []
    /// Whether the server has said what is in this chat.
    @Published private(set) var hasLoaded = false
    @Published private(set) var hasMoreHistory = false
    @Published private(set) var isLoadingHistory = false

    @Published var inputText = ""
    let attachments = ComposerAttachments()

    // MARK: - All chats

    /// The connected agents.
    @Published private(set) var availableRecipients: [CrewMember] = []
    @Published private(set) var hasLoadedRecipients = false
    /// How many messages the user hasn't read, by agent.
    @Published private(set) var unreadCounts: [String: Int] = [:]

    // MARK: - Connection

    @Published private(set) var communicationMethod = CommunicationMethod.http
    @Published private(set) var connectionState = ConnectionState.connecting
    /// When the server last answered.
    @Published private(set) var lastPollTime: Date?
    static let pollingInterval: TimeInterval = 30

    // MARK: - Search

    @Published var searchQuery = ""
    @Published private(set) var isSearching = false
    /// Nil while there is nothing to search for.
    @Published private(set) var searchResults: [PersistentMessage]?
    @Published private(set) var searchError: String?

    // MARK: - Voice

    @Published private(set) var isRecordingVoice = false
    @Published private(set) var speechAuthorizationStatus: SpeechAuthorizationStatus = .notDetermined
    @Published private(set) var speechError: String?
    @Published private(set) var isPlayingAudio = false
    @Published private(set) var isSynthesizing = false
    @Published private(set) var playingMessageId: String?

    // MARK: - Dependencies

    private let apiClient: APIClient
    private let live: LiveConnection
    private let outbox: Outbox
    private let cache: ResponseCache
    private let defaults: UserDefaults
    /// Speech service is created lazily on first voice input to avoid blocking
    /// the main thread with SFSpeechRecognizer init (~3-5 seconds).
    private var speechService: (any SpeechRecognitionServiceProtocol)?
    private var speechServiceInitialized = false
    private var ttsService: (any TTSPlaybackServiceProtocol)?
    private var ttsServiceResolved = false
    private var speechCancellables = Set<AnyCancellable>()

    // MARK: - Private State

    private struct Draft {
        let text: String
        let pictures: [PendingAttachment]
    }

    /// What the server has of the open chat.
    private var timeline = MessageTimeline()
    /// What the user has started to write in the other chats.
    private var drafts: [String: Draft] = [:]
    /// False while the open chat is only the one from last time, or the first in the list.
    private var hasChosenRecipient = false
    private var isVisible = false
    private var isLive = false
    /// Whether the server answered the last request. Nil while that isn't known yet.
    private var serverAnswers: Bool?
    private var polling: Task<Void, Never>?
    private var lastDelivery: Task<Void, Never>?
    private var searching: Task<Void, Never>?
    private var scheduled = Set<String>()

    private static let recipientKey = "lastChatRecipient"

    // MARK: - Init

    init(
        apiClient: APIClient? = nil,
        speechService: (any SpeechRecognitionServiceProtocol)? = nil,
        ttsService: (any TTSPlaybackServiceProtocol)? = nil,
        live: LiveConnection? = nil,
        outbox: Outbox? = nil,
        cache: ResponseCache? = nil,
        defaults: UserDefaults = .standard
    ) {
        self.apiClient = apiClient ?? AppState.shared.apiClient
        self.live = live ?? LiveConnection()
        self.outbox = outbox
            ?? Outbox(file: .applicationSupportDirectory.appending(path: "unsent-messages.json"))
        self.cache = cache ?? .shared
        self.defaults = defaults
        // Store injected services if provided (for testing); otherwise leave nil for lazy creation.
        // SpeechRecognitionService init blocks for 3-5s (SFSpeechRecognizer), so we MUST NOT
        // create it eagerly. TTSPlaybackService also configures AVAudioSession synchronously.
        self.speechService = speechService
        self.speechServiceInitialized = speechService != nil
        self.ttsService = ttsService
        self.ttsServiceResolved = ttsService != nil
        selectedRecipient = defaults.string(forKey: Self.recipientKey) ?? ""
        super.init()

        if speechService != nil { setupSpeechBindings() }
        if ttsService != nil { setupPlaybackObservers() }
        setupLiveConnection()
        // The send button depends on the pictures, too.
        attachments.objectWillChange
            .sink { [weak self] in self?.objectWillChange.send() }
            .store(in: &cancellables)

        showKeptMessages()
        Task {
            await self.cache.loadPersistedChatMessages()
            if !hasLoaded, timeline.messages.isEmpty { showKeptMessages() }
        }
    }

    deinit {
        polling?.cancel()
    }

    private func setupLiveConnection() {
        live.$state
            .dropFirst()
            .sink { [weak self] in self?.liveConnectionChanged(to: $0) }
            .store(in: &cancellables)
        live.incomingMessage
            .sink { [weak self] in self?.receive($0) }
            .store(in: &cancellables)
        live.agentStatusChange
            .sink { [weak self] agent in
                guard let self, agent == selectedRecipient else { return }
                soon("recipients") { [weak self] in await self?.loadRecipients() }
            }
            .store(in: &cancellables)
    }

    // MARK: - Lifecycle

    override func onAppear() {
        isVisible = true
        connect()
        Task {
            async let recipients: Void = loadRecipients()
            async let unread: Void = loadUnreadCounts()
            await refresh()
            _ = await (recipients, unread)
            openAnotherChatIfThisOneIsGone()
        }
    }

    override func onDisappear() {
        isVisible = false
        stopPolling()
        live.disconnect()
    }

    /// Starts over, for when the server couldn't be reached.
    func reconnect() {
        connect()
        Task { await refresh() }
    }

    private func connect() {
        serverAnswers = nil
        live.connect(to: apiClient.configuration)
    }

    // MARK: - Choosing a chat

    /// - Returns: The loading of the chat, for those who want to wait for it.
    @discardableResult
    func setRecipient(_ agentId: String) -> Task<Void, Never>? {
        hasChosenRecipient = true
        guard agentId != selectedRecipient else { return nil }
        open(agentId)
        return Task { await refresh() }
    }

    private func open(_ agentId: String) {
        // What is being said isn't for the other agent.
        speechService?.cancelRecording()
        drafts[selectedRecipient] = Draft(text: inputText, pictures: attachments.items)
        selectedRecipient = agentId
        defaults.set(agentId, forKey: Self.recipientKey)

        let draft = drafts[agentId]
        inputText = draft?.text ?? ""
        attachments.clear()
        draft?.pictures.forEach { attachments.add($0) }

        hasLoaded = false
        clearError()
        clearSearch()
        showKeptMessages()
    }

    /// The chat from last time stays, unless nobody has written in it and its agent is gone.
    private func openAnotherChatIfThisOneIsGone() {
        guard !hasChosenRecipient, let first = availableRecipients.first else { return }
        let isGone = hasLoaded && messages.isEmpty && recipient == nil
        guard selectedRecipient.isEmpty || isGone else { return }
        open(first.id)
        Task { await refresh() }
    }

    /// Nil when the agent isn't connected any more.
    var recipient: CrewMember? {
        availableRecipients.first { $0.id == selectedRecipient }
    }

    var recipientDisplayName: String {
        (recipient?.name ?? selectedRecipient.replacingOccurrences(of: "/", with: "")).uppercased()
    }

    func loadRecipients() async {
        switch await ask({ try await apiClient.getAgents() }) {
        case .success(let agents):
            availableRecipients = agents
            hasLoadedRecipients = true
            updateUnreadTotal()
        case .failure(let error):
            handleError(error)
        }
    }

    // MARK: - Reading

    override func refresh() async {
        let agent = selectedRecipient
        guard !agent.isEmpty else { return }
        await performAsyncAction(showLoading: messages.isEmpty) {
            let answer = await self.ask { try await self.apiClient.getDirectMessages(with: agent) }
            guard agent == self.selectedRecipient else { return }
            let page = try answer.get()

            let known = Set(self.timeline.messages.map(\.id))
            self.timeline.update(with: page)
            self.outbox.removeDelivered(page.items.filter { !known.contains($0.id) })
            self.hasLoaded = true
            self.timelineChanged()
            if page.items.contains(where: { !$0.isFromUser && $0.deliveryStatus != .read }) {
                self.markAsRead()
            }
        }
    }

    func loadMoreHistory() async {
        guard !isLoadingHistory, timeline.hasOlder, let oldest = timeline.messages.first else { return }
        isLoadingHistory = true
        defer { isLoadingHistory = false }

        let agent = selectedRecipient
        let answer = await ask { try await apiClient.getDirectMessages(with: agent, before: oldest) }
        guard agent == selectedRecipient else { return }
        switch answer {
        case .success(let page):
            timeline.prepend(page, before: oldest)
            timelineChanged()
        case .failure(let error):
            handleError(error)
        }
    }

    private func receive(_ message: PersistentMessage) {
        guard message.isDirect(with: selectedRecipient) else {
            // What agents write to each other or in a channel isn't for the user to read here.
            if message.recipient == "user" {
                soon("unread") { [weak self] in await self?.loadUnreadCounts() }
            }
            return
        }
        guard timeline.add(message) else { return }
        // One of the user's own also comes in live, often before the answer to sending it.
        outbox.removeDelivered([message])
        timelineChanged()
        if !message.isFromUser { markAsRead() }
    }

    /// Shows what is known of the open chat until the server answers.
    private func showKeptMessages() {
        let agent = selectedRecipient
        // Older versions of the app also kept messages of other chats, and unsent ones.
        timeline = MessageTimeline(cache.chatMessages(forAgent: agent).filter {
            $0.isDirect(with: agent) && !$0.id.hasPrefix("local-")
        })
        showMessages()
    }

    private func timelineChanged() {
        cache.updateChatMessages(timeline.messages, forAgent: selectedRecipient)
        showMessages()
    }

    private func showMessages() {
        let unsent = outbox.messages.filter { $0.agentId == selectedRecipient }
        for picture in unsent.flatMap(\.pictures) {
            AttachmentImageLoader.prime(attachmentId: picture.previewId, data: picture.data)
        }
        messages = timeline.messages + unsent.map(\.preview)
        hasMoreHistory = timeline.hasOlder
    }

    // MARK: - Unread messages

    func loadUnreadCounts() async {
        guard case .success(let answer) = await ask({ try await apiClient.getUnreadCounts() }) else { return }
        unreadCounts = Dictionary(answer.counts.map { ($0.agentId, $0.count) }, uniquingKeysWith: +)
        if unreadCounts[selectedRecipient] != nil { markAsRead() }
        updateUnreadTotal()
    }

    /// What the user can see counts as read.
    private func markAsRead() {
        guard isVisible else { return }
        let agent = selectedRecipient
        unreadCounts[agent] = nil
        updateUnreadTotal()
        soon("read \(agent)") { [apiClient] in
            _ = try? await apiClient.markAllMessagesRead(agentId: agent)
        }
    }

    /// Only of the agents in the list. The others can't be opened from there, so the number
    /// would never go away.
    private func updateUnreadTotal() {
        guard !availableRecipients.isEmpty else { return }
        AppState.shared.updateUnreadMailCount(
            availableRecipients.reduce(0) { $0 + unreadCounts[$1.id, default: 0] }
        )
    }

    // MARK: - Writing

    /// A picture needs no text.
    var canSend: Bool {
        !selectedRecipient.isEmpty && (!trimmedInput.isEmpty || !attachments.isEmpty)
    }

    private var trimmedInput: String {
        inputText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func sendMessage() async {
        guard canSend else { return }
        let message = outbox.add(trimmedInput, pictures: attachments.items, to: selectedRecipient)
        inputText = ""
        attachments.clear()
        await send(message)
    }

    /// Sends a message again that has failed.
    func retry(_ message: PersistentMessage) async {
        guard let message = outbox.retry(message.id) else { return }
        await send(message)
    }

    /// Gives up on a message that has failed.
    func discard(_ message: PersistentMessage) {
        outbox.remove(message.id)
        showMessages()
    }

    /// One after the other, so that they arrive in the order in which they were written.
    private func send(_ message: Outbox.Message) async {
        showMessages()
        let previous = lastDelivery
        let delivery = Task {
            await previous?.value
            await deliver(message)
        }
        lastDelivery = delivery
        await delivery.value
    }

    private func deliver(_ message: Outbox.Message) async {
        let time = BackgroundTime(for: "Send a message")
        defer { time.end() }

        let answer = await ask {
            var uploads: [UploadResult] = []
            for picture in message.pictures {
                let upload = try await apiClient.uploadImage(
                    data: picture.data, filename: picture.filename, mimeType: picture.mimeType
                )
                AttachmentImageLoader.prime(attachmentId: upload.id, data: picture.data)
                uploads.append(upload)
            }
            let answer = try await apiClient.sendChatMessage(
                agentId: message.agentId,
                body: message.text,
                attachmentIds: uploads.isEmpty ? nil : uploads.map(\.id)
            )
            return message.delivered(answer, uploads: uploads)
        }

        switch answer {
        case .success(let delivered):
            outbox.remove(message.id)
            if message.agentId == selectedRecipient {
                timeline.add(delivered)
                timelineChanged()
            }
        case .failure(let error):
            outbox.fail(message.id)
            showMessages()
            // Its bubble says that it wasn't sent. The reason matters when trying again won't help.
            if (error as? APIClientError)?.isRetryable != true { handleError(error) }
        }
    }

    /// Send a voice transcription as a message
    func sendVoiceTranscription(_ text: String) async {
        inputText = text
        await sendMessage()
    }

    // MARK: - Connection

    private func liveConnectionChanged(to state: WebSocketConnectionState) {
        let wasLive = isLive
        isLive = state == .connected
        switch state {
        case .connected:
            stopPolling()
            // Something may have come in while there was no connection.
            Task {
                await refresh()
                await loadUnreadCounts()
            }
        case .connecting, .authenticating:
            break
        case .reconnecting, .disconnected:
            if wasLive { serverAnswers = nil }
            startPolling()
        }
        updateConnectionState()
    }

    private func startPolling() {
        guard isVisible, polling == nil else { return }
        polling = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(nanoseconds: UInt64(Self.pollingInterval * 1_000_000_000))
            }
        }
    }

    private func stopPolling() {
        polling?.cancel()
        polling = nil
    }

    /// Sends a request and notes whether the server answers.
    private func ask<Answer>(_ request: () async throws -> Answer) async -> Result<Answer, any Error> {
        do {
            let answer = try await request()
            noteServer(answers: true)
            return .success(answer)
        } catch {
            let wasCancelled = error is CancellationError || error as? APIClientError == .cancelled
            if !wasCancelled { noteServer(answers: !isConnectionProblem(error)) }
            return .failure(error)
        }
    }

    private func isConnectionProblem(_ error: any Error) -> Bool {
        (error as? APIClientError)?.isConnectionProblem == true
    }

    private func noteServer(answers: Bool) {
        serverAnswers = answers
        if answers { lastPollTime = Date() }
        updateConnectionState()
    }

    private func updateConnectionState() {
        communicationMethod = isLive ? .websocket : .http
        switch serverAnswers {
        case _ where isLive, true?: connectionState = .connected
        case false?: connectionState = .disconnected
        case nil: connectionState = .connecting
        }
    }

    override func handleError(_ error: any Error) {
        // A banner says so already, and goes away by itself.
        if connectionState == .disconnected, isConnectionProblem(error) { return }
        super.handleError(error)
    }

    var serverURL: String {
        apiClient.configuration.baseURL.host ?? "localhost"
    }

    /// Waits a moment first, because these events come in bursts. One call is enough for all.
    private func soon(_ name: String, _ work: @escaping () async -> Void) {
        guard scheduled.insert(name).inserted else { return }
        Task {
            try? await Task.sleep(nanoseconds: 500_000_000)
            scheduled.remove(name)
            await work()
        }
    }

    // MARK: - Search

    /// Searches the open chat once the user has stopped typing.
    func performSearch() {
        searching?.cancel()
        searchError = nil
        let query = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        isSearching = !query.isEmpty
        guard isSearching else {
            searchResults = nil
            return
        }

        let conversation = Conversation.directId(with: selectedRecipient)
        searching = Task {
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            let answer = await ask { try await apiClient.searchMessages(query: query, conversationId: conversation) }
            guard !Task.isCancelled else { return }

            isSearching = false
            switch answer {
            case .success(let found):
                searchResults = found
            case .failure(let error):
                searchResults = nil
                searchError = error.localizedDescription
            }
        }
    }

    func clearSearch() {
        searchQuery = ""
        performSearch()
    }

    // MARK: - Lazy Service Accessors

    /// Lazily resolves TTS service on first use. Avoids AVAudioSession.setActive() during init.
    private func resolveTTSService() -> (any TTSPlaybackServiceProtocol)? {
        if ttsServiceResolved { return ttsService }
        ttsServiceResolved = true
        let resolved = DependencyContainer.shared.resolveOptional((any TTSPlaybackServiceProtocol).self)
            ?? TTSPlaybackService(apiClient: apiClient, baseURL: AppState.shared.apiBaseURL)
        ttsService = resolved
        setupPlaybackObservers()
        return resolved
    }

    /// Lazily creates SpeechRecognitionService on first use. SFSpeechRecognizer init blocks for ~3-5s.
    private func resolveSpeechService() -> (any SpeechRecognitionServiceProtocol)? {
        if speechServiceInitialized { return speechService }
        speechServiceInitialized = true
        let service = SpeechRecognitionService()
        speechService = service
        setupSpeechBindings()
        return service
    }

    // MARK: - TTS Setup

    private func setupPlaybackObservers() {
        guard let service = ttsService else { return }
        // Observe playback state changes
        service.statePublisher
            .receive(on: DispatchQueue.main)
            .sink { [weak self] state in
                self?.isPlayingAudio = state.isPlaying
                // Clear playingMessageId when playback stops
                if !state.isPlaying {
                    self?.playingMessageId = nil
                }
            }
            .store(in: &cancellables)

        // Sync volume from user preferences
        let savedVolume = UserDefaults.standard.double(forKey: "voiceVolume")
        self.ttsService?.volume = Float(savedVolume == 0 ? 0.8 : savedVolume)
    }

    // MARK: - Voice Input

    /// Toggle voice recording on/off
    func toggleVoiceRecording() {
        guard let service = resolveSpeechService() else {
            speechError = "Speech recognition not available"
            return
        }

        if isRecordingVoice {
            service.stopRecording()
        } else {
            startVoiceRecording()
        }
    }

    /// Start voice recording after checking authorization
    private func startVoiceRecording() {
        guard let service = speechService else { return }

        if service.authorizationStatus == .authorized {
            do {
                try service.startRecording()
            } catch {
                speechError = error.localizedDescription
            }
        } else {
            Task {
                let status = await service.requestAuthorization()
                if status == .authorized {
                    do {
                        try service.startRecording()
                    } catch {
                        self.speechError = error.localizedDescription
                    }
                } else {
                    self.speechError = status.errorMessage
                }
            }
        }
    }

    /// Set up bindings to speech service publishers
    private func setupSpeechBindings() {
        guard let service = speechService else { return }

        service.statePublisher
            .receive(on: DispatchQueue.main)
            .map { $0.isRecording }
            .assign(to: &$isRecordingVoice)

        service.transcriptionPublisher
            .receive(on: DispatchQueue.main)
            .sink { [weak self] text in
                guard let self = self, self.isRecordingVoice else { return }
                self.inputText = text
            }
            .store(in: &speechCancellables)

        service.finalTranscriptionPublisher
            .receive(on: DispatchQueue.main)
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .sink { [weak self] text in
                guard let self = self else { return }
                Task {
                    await self.sendVoiceTranscription(text)
                }
            }
            .store(in: &speechCancellables)

        service.authorizationStatusPublisher
            .receive(on: DispatchQueue.main)
            .assign(to: &$speechAuthorizationStatus)

        service.statePublisher
            .receive(on: DispatchQueue.main)
            .sink { [weak self] state in
                if case .error(let message) = state {
                    self?.speechError = message
                }
            }
            .store(in: &speechCancellables)
    }

    /// Clear speech error
    func clearSpeechError() {
        speechError = nil
    }

    // MARK: - TTS Playback

    /// Synthesizes and plays TTS audio for a message
    func playAudio(for message: PersistentMessage) async {
        guard !isSynthesizing else { return }

        isSynthesizing = true
        playingMessageId = message.id

        do {
            let request = SynthesizeRequest(text: message.body, messageId: message.id)
            let response = try await apiClient.synthesizeSpeech(request)

            resolveTTSService()?.enqueue(
                text: message.body,
                response: response,
                priority: .normal,
                metadata: ["messageId": message.id]
            )

            isSynthesizing = false
        } catch {
            isSynthesizing = false
            playingMessageId = nil
            handleError(error)
        }
    }

    /// Stops audio playback
    func stopAudio() {
        ttsService?.stop()
        playingMessageId = nil
    }

    /// Check if a specific message is currently playing
    func isPlaying(message: PersistentMessage) -> Bool {
        playingMessageId == message.id && isPlayingAudio
    }

    /// Check if a specific message is currently synthesizing
    func isSynthesizing(message: PersistentMessage) -> Bool {
        playingMessageId == message.id && isSynthesizing
    }
}

/// A little more time when the user leaves the app right after sending.
@MainActor
private final class BackgroundTime {
    private var task = UIBackgroundTaskIdentifier.invalid

    init(for purpose: String) {
        task = UIApplication.shared.beginBackgroundTask(withName: purpose) { [weak self] in self?.end() }
    }

    func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}
