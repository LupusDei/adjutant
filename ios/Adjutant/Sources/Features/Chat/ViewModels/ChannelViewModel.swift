import Foundation
import Combine
import AdjutantKit

/// The channels, and the messages and members of the open one.
@MainActor
final class ChannelViewModel: BaseViewModel {
    // MARK: - Published State

    /// All channels known to the dashboard (newest-created first).
    @Published private(set) var channels: [Channel] = []

    /// The channel currently open in the room view, or nil for the list.
    @Published private(set) var selectedChannelId: String?

    /// Messages of the currently-open channel, oldest first.
    @Published private(set) var messages: [PersistentMessage] = []
    /// Whether the server has said what is in the open channel.
    @Published private(set) var hasLoadedMessages = false
    @Published private(set) var hasMoreHistory = false
    @Published private(set) var isLoadingHistory = false

    private var timeline = MessageTimeline() {
        didSet {
            messages = timeline.messages
            hasMoreHistory = timeline.hasOlder
        }
    }

    /// Members of the currently-open channel (adj-4wrro). Drives the roster
    /// sheet and lets the add-agent picker filter out existing members. Empty
    /// when no channel is open or the roster hasn't loaded yet.
    @Published private(set) var members: [ChannelMember] = []
    @Published private var hasLoadedMembers = false

    /// Draft text for the open channel's composer.
    @Published var inputText: String = ""
    /// What the user has started to write in the other channels.
    private var drafts: [String: String] = [:]

    // MARK: - Membership

    /// Channels the operator has joined. Channels the user created or explicitly
    /// joined are members; this gates whether the room view lets them post.
    @Published private var joinedChannelIds: Set<String> = []

    // MARK: - Dependencies

    /// The canonical member id for the dashboard operator (matches the backend
    /// `USER_MEMBER_ID`). Channel actions act on the user's behalf.
    static let userMemberId = "user"

    private let apiClient: APIClient
    private let live: LiveConnection

    // MARK: - Init

    init(apiClient: APIClient? = nil, live: LiveConnection? = nil) {
        self.apiClient = apiClient ?? AppState.shared.apiClient
        self.live = live ?? LiveConnection()
        super.init()

        self.live.incomingMessage
            .sink { [weak self] in self?.applyIncoming($0) }
            .store(in: &cancellables)
        self.live.$state
            .filter { $0 == .connected }
            .sink { [weak self] _ in self?.followOpenChannel() }
            .store(in: &cancellables)
    }

    // MARK: - Lifecycle

    override func refresh() async {
        await loadChannels()
    }

    // MARK: - Loading

    /// Fetch the full channel list. Errors surface via `errorMessage` and leave
    /// the previous list intact.
    func loadChannels() async {
        await performAsyncAction(showLoading: channels.isEmpty) {
            let response = try await self.apiClient.listChannels()
            self.channels = response.channels
        }
    }

    // MARK: - Mutations

    /// Create a channel, insert it at the top of the list, mark the operator a
    /// member (the backend adds the creator as owner), and open it.
    func createChannel(title: String) async {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            errorMessage = "Channel name cannot be empty."
            return
        }
        await performAsyncAction(showLoading: false) {
            let channel = try await self.apiClient.createChannel(title: trimmed)
            // De-dupe defensively in case a concurrent loadChannels already added it.
            if !self.channels.contains(where: { $0.id == channel.id }) {
                self.channels.insert(channel, at: 0)
            }
            self.joinedChannelIds.insert(channel.id)
            self.selectChannel(channel.id)
        }
    }

    /// Join a channel as the operator. On success the channel is marked a member, and if it is
    /// open, its members are loaded again.
    func joinChannel(_ channelId: String) async {
        await performAsyncAction(showLoading: false) {
            try await self.apiClient.joinChannel(
                channelId: channelId,
                memberId: Self.userMemberId,
                memberKind: .user
            )
            self.joinedChannelIds.insert(channelId)
            if self.selectedChannelId == channelId { try await self.fetchMembers(of: channelId) }
        }
    }

    /// Leave a channel as the operator. On success membership is cleared, and if
    /// the channel was open the selection is reset to the list.
    func leaveChannel(_ channelId: String) async {
        await performAsyncAction(showLoading: false) {
            try await self.apiClient.leaveChannel(
                channelId: channelId,
                memberId: Self.userMemberId
            )
            self.joinedChannelIds.remove(channelId)
            if self.selectedChannelId == channelId { self.clearSelection() }
        }
    }

    // MARK: - Selection

    /// Open a channel's room view. The view loads the messages when it appears, so that
    /// selection stays a pure, synchronous state change (no network side effect).
    func selectChannel(_ channelId: String) {
        clearSelection()
        selectedChannelId = channelId
        inputText = drafts[channelId] ?? ""
    }

    /// Close the room view and return to the channel list.
    func clearSelection() {
        if let selectedChannelId { drafts[selectedChannelId] = inputText }
        selectedChannelId = nil
        timeline = MessageTimeline()
        hasLoadedMessages = false
        members = []
        hasLoadedMembers = false
        inputText = ""
        clearError()
    }

    // MARK: - The open channel

    /// The room view is on screen. What is written in the channel now comes in live.
    func channelAppeared() {
        live.connect(to: apiClient.configuration)
    }

    func channelDisappeared() {
        live.disconnect()
    }

    /// Runs after every reconnect, because the server has forgotten the subscription by then,
    /// and messages may have come in meanwhile.
    private func followOpenChannel() {
        guard let channelId = selectedChannelId else { return }
        live.subscribeToChannel(channelId)
        Task { await loadMessages() }
    }

    /// Load the open channel's messages, scoped strictly by conversation id.
    func loadMessages() async {
        guard let channelId = selectedChannelId else { return }
        await performAsyncAction(showLoading: messages.isEmpty) {
            let page = try await self.apiClient.getConversationMessages(conversationId: channelId, limit: 50)
            // Guard against a race where the user switched channels mid-flight.
            guard self.selectedChannelId == channelId else { return }
            self.timeline.update(with: page)
            self.hasLoadedMessages = true
        }
    }

    func loadMoreHistory() async {
        guard !isLoadingHistory, timeline.hasOlder,
              let channelId = selectedChannelId, let oldest = timeline.messages.first else { return }
        isLoadingHistory = true
        defer { isLoadingHistory = false }
        await performAsyncAction(showLoading: false) {
            let page = try await self.apiClient.getConversationMessages(
                conversationId: channelId, before: oldest.createdAt, beforeId: oldest.id, limit: 50
            )
            guard self.selectedChannelId == channelId else { return }
            self.timeline.prepend(page, before: oldest)
        }
    }

    // MARK: - Members (adj-4wrro)

    /// Load the open channel's membership roster, scoped strictly by the open
    /// channel id. A no-op when no channel is open. Guards against the
    /// switch-mid-flight race the same way ``loadMessages()`` does so a late
    /// payload for a closed room never lands.
    func loadMembers() async {
        guard let channelId = selectedChannelId else { return }
        await performAsyncAction(showLoading: false) {
            try await self.fetchMembers(of: channelId)
        }
    }

    private func fetchMembers(of channelId: String) async throws {
        let fetched = try await apiClient.getChannelMembers(channelId: channelId)
        guard selectedChannelId == channelId else { return }
        members = fetched
        hasLoadedMembers = true
        if let index = channels.firstIndex(where: { $0.id == channelId }) {
            channels[index].memberCount = fetched.count
        }
        // Hydrate the operator's membership from the SERVER (source of truth),
        // not just the in-memory create/join history. Without this,
        // `joinedChannelIds` is empty after an app restart or for channels
        // created elsewhere (web/agent), so `canSend` — which gates the send
        // button on `isMember` — stayed false forever (dead-send-button bug).
        if fetched.contains(where: { $0.memberId == Self.userMemberId }) {
            joinedChannelIds.insert(channelId)
        } else {
            joinedChannelIds.remove(channelId)
        }
    }

    /// Add an agent to the open channel, then refresh the roster (adj-4wrro).
    ///
    /// The agent joins with ``MemberKind/agent`` — never as the operator. A
    /// no-op when no channel is open. On join failure the roster is left intact
    /// and the error surfaces via `errorMessage`; the reload only runs after a
    /// successful join.
    func addMember(agentId: String) async {
        guard let channelId = selectedChannelId else { return }
        let trimmed = agentId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            errorMessage = "Agent id cannot be empty."
            return
        }
        await performAsyncAction(showLoading: false) {
            try await self.apiClient.joinChannel(
                channelId: channelId,
                memberId: trimmed,
                memberKind: .agent
            )
            // Reload only the open channel's roster; bail if the user navigated away.
            guard self.selectedChannelId == channelId else { return }
            try await self.fetchMembers(of: channelId)
        }
    }

    /// Post the composer's text to the open channel as the operator. If that fails, the text
    /// goes back to the composer.
    func sendMessage() async {
        let text = inputText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let channelId = selectedChannelId else { return }
        inputText = ""
        await performAsyncAction(showLoading: false) {
            let ack: SendChatMessageResponse
            do {
                ack = try await self.apiClient.postToChannel(
                    channelId: channelId,
                    body: text,
                    senderId: Self.userMemberId
                )
            } catch {
                self.returnToComposer(text, of: channelId)
                throw error
            }
            guard self.selectedChannelId == channelId else { return }
            self.timeline.add(PersistentMessage(
                id: ack.messageId,
                agentId: Self.userMemberId,
                recipient: channelId,
                role: .user,
                body: text,
                deliveryStatus: .delivered,
                conversationId: channelId,
                createdAt: ack.timestamp,
                updatedAt: ack.timestamp
            ))
        }
    }

    /// Keeps what couldn't be posted, unless the user is writing something else by now.
    private func returnToComposer(_ text: String, of channelId: String) {
        if selectedChannelId == channelId {
            if inputText.isEmpty { inputText = text }
        } else if drafts[channelId, default: ""].isEmpty {
            drafts[channelId] = text
        }
    }

    /// Adds a message that came in live, if it belongs to the open channel.
    func applyIncoming(_ message: PersistentMessage) {
        guard let channelId = selectedChannelId, message.conversationId == channelId else { return }
        timeline.add(message)
    }

    /// Whether the composer can send (non-empty draft + an open channel the
    /// operator is a member of).
    var canSend: Bool {
        guard let id = selectedChannelId else { return false }
        return isMember(id) && !inputText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Whether the user has to join the open channel before they can write in it.
    var canJoin: Bool {
        guard let id = selectedChannelId else { return false }
        return hasLoadedMembers && !isMember(id)
    }

    /// The currently-open channel, if any.
    var selectedChannel: Channel? {
        guard let id = selectedChannelId else { return nil }
        return channels.first(where: { $0.id == id })
    }

    /// Whether the operator is a member of the given channel.
    func isMember(_ channelId: String) -> Bool {
        joinedChannelIds.contains(channelId)
    }
}
