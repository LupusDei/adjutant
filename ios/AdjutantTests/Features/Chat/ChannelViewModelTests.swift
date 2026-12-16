import XCTest
import Combine
import AdjutantKit
@testable import AdjutantUI

/// The channels, and the messages and members of the open one.
@MainActor
final class ChannelViewModelTests: XCTestCase {
    private var viewModel: ChannelViewModel!
    private var mockAPIClient: APIClient!
    private let live = LiveConnectionStub()

    override func setUp() async throws {
        mockAPIClient = createMockAPIClient()
        viewModel = ChannelViewModel(apiClient: mockAPIClient, live: live.connection)
    }

    override func tearDown() async throws {
        viewModel = nil
        mockAPIClient = nil
        MockURLProtocol.mockHandler = nil
    }

    // MARK: - Initial state

    func testInitialState() {
        XCTAssertTrue(viewModel.channels.isEmpty)
        XCTAssertNil(viewModel.selectedChannelId)
        XCTAssertNil(viewModel.errorMessage)
        XCTAssertFalse(viewModel.isMember("anything"))
    }

    // MARK: - loadChannels

    func testLoadChannelsPopulatesList() async {
        MockURLProtocol.mockHandler = mockChannelsList([
            channelJSON(id: "chan-ops", title: "ops", memberCount: 3),
            channelJSON(id: "chan-dev", title: "dev", memberCount: 1),
        ])

        await viewModel.loadChannels()

        XCTAssertEqual(viewModel.channels.count, 2)
        XCTAssertEqual(viewModel.channels.first?.title, "ops")
        XCTAssertEqual(viewModel.channels.first?.memberCount, 3)
        XCTAssertNil(viewModel.errorMessage)
    }

    func testLoadChannelsEmpty() async {
        MockURLProtocol.mockHandler = mockChannelsList([])
        await viewModel.loadChannels()
        XCTAssertTrue(viewModel.channels.isEmpty)
    }

    func testLoadChannelsSetsErrorOnFailure() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 500, code: "SERVER_ERROR", message: "boom"
        )
        await viewModel.loadChannels()
        XCTAssertNotNil(viewModel.errorMessage)
        XCTAssertTrue(viewModel.channels.isEmpty)
    }

    // MARK: - createChannel

    func testCreateChannelPrependsAndSelects() async {
        MockURLProtocol.mockHandler = { request in
            // The create POST returns a bare Conversation; subsequent list reads
            // are not exercised here — createChannel inserts the returned channel.
            try MockURLProtocol.mockResponse(
                statusCode: 201,
                json: [
                    "success": true,
                    "data": self.channelJSON(id: "chan-new", title: "new-room", memberCount: nil),
                    "timestamp": "2026-05-29T12:00:00.000Z"
                ]
            )(request)
        }

        await viewModel.createChannel(title: "new-room")

        XCTAssertTrue(viewModel.channels.contains(where: { $0.id == "chan-new" }))
        // Creator is a member; selecting the new channel is the natural next step.
        XCTAssertTrue(viewModel.isMember("chan-new"))
        XCTAssertEqual(viewModel.selectedChannelId, "chan-new")
    }

    func testCreateChannelSetsErrorOnFailure() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 400, code: "BAD_REQUEST", message: "title required"
        )
        await viewModel.createChannel(title: "")
        XCTAssertNotNil(viewModel.errorMessage)
        XCTAssertTrue(viewModel.channels.isEmpty)
    }

    // MARK: - join / leave membership

    func testJoinChannelMarksMembership() async {
        MockURLProtocol.mockHandler = mockActionAck()
        await viewModel.joinChannel("chan-ops")
        XCTAssertTrue(viewModel.isMember("chan-ops"))
    }

    func testLeaveChannelClearsMembership() async {
        MockURLProtocol.mockHandler = mockActionAck()
        await viewModel.joinChannel("chan-ops")
        XCTAssertTrue(viewModel.isMember("chan-ops"))

        await viewModel.leaveChannel("chan-ops")
        XCTAssertFalse(viewModel.isMember("chan-ops"))
    }

    func testLeaveSelectedChannelClearsSelection() async {
        MockURLProtocol.mockHandler = mockActionAck()
        await viewModel.joinChannel("chan-ops")
        viewModel.selectChannel("chan-ops")
        XCTAssertEqual(viewModel.selectedChannelId, "chan-ops")

        await viewModel.leaveChannel("chan-ops")
        XCTAssertNil(viewModel.selectedChannelId)
    }

    func testJoinChannelSetsErrorOnFailure() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 404, code: "NOT_FOUND", message: "no channel"
        )
        await viewModel.joinChannel("nope")
        XCTAssertNotNil(viewModel.errorMessage)
        XCTAssertFalse(viewModel.isMember("nope"))
    }

    // MARK: - Selection

    func testKeepsWhatTheUserIsWritingInEachChannel() {
        viewModel.selectChannel("chan-ops")
        viewModel.inputText = "Half a sen"

        viewModel.clearSelection()
        XCTAssertNil(viewModel.selectedChannelId)
        viewModel.selectChannel("chan-dev")
        XCTAssertEqual(viewModel.inputText, "")

        viewModel.selectChannel("chan-ops")
        XCTAssertEqual(viewModel.inputText, "Half a sen")
    }

    // MARK: - Messages

    func testLoadsTheMessagesAndOlderOnes() async {
        let server = ChatServerStub()
        server.messages = (1...60).map {
            channelMessage(id: "m\($0)", channelId: "chan-ops", at: String(format: "2026-12-15T10:00:%02dZ", $0 - 1))
        }
        viewModel = ChannelViewModel(apiClient: server.client, live: live.connection)
        viewModel.selectChannel("chan-ops")
        XCTAssertFalse(viewModel.hasLoadedMessages)

        await viewModel.loadMessages()
        XCTAssertEqual(viewModel.messages.map(\.id), (11...60).map { "m\($0)" })
        XCTAssertTrue(viewModel.hasLoadedMessages)
        XCTAssertTrue(viewModel.hasMoreHistory)

        await viewModel.loadMoreHistory()
        XCTAssertEqual(viewModel.messages.map(\.id), (1...60).map { "m\($0)" })
        XCTAssertFalse(viewModel.hasMoreHistory)
    }

    func testLoadsWhatCameInWhileTheConnectionWasDown() async {
        let server = ChatServerStub()
        viewModel = ChannelViewModel(apiClient: server.client, live: live.connection)
        viewModel.selectChannel("chan-ops")
        viewModel.channelAppeared()
        await live.connect()
        await waitUntil { self.viewModel.hasLoadedMessages }
        live.lose()
        server.messages = [channelMessage(id: "m1", channelId: "chan-ops")]

        await live.connect()

        await waitUntil { self.viewModel.messages.map(\.id) == ["m1"] }
        viewModel.channelDisappeared()
        XCTAssertEqual(live.clients.last?.connectionStateSubject.value, .disconnected)
    }

    func testWhatCantBePostedGoesBackToTheComposer() async {
        viewModel.selectChannel("chan-ops")
        viewModel.inputText = "Hello everyone"
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 403, code: "FORBIDDEN", message: "user is not a member of this channel"
        )

        await viewModel.sendMessage()

        XCTAssertEqual(viewModel.inputText, "Hello everyone")
        XCTAssertEqual(viewModel.errorMessage, "user is not a member of this channel")
        XCTAssertTrue(viewModel.messages.isEmpty)
    }

    func testWhatCantBePostedDoesntEndUpInAnotherChannel() async {
        let gate = NSLock()
        gate.lock()
        viewModel.selectChannel("chan-ops")
        viewModel.inputText = "Hello everyone"
        MockURLProtocol.mockHandler = { request in
            gate.withLock {}
            return try MockURLProtocol.mockError(statusCode: 500, code: "FAILED", message: "No")(request)
        }
        let posting = Task { await viewModel.sendMessage() }
        await waitUntil { self.viewModel.inputText.isEmpty }

        viewModel.selectChannel("chan-dev")
        gate.unlock()
        await posting.value

        XCTAssertEqual(viewModel.inputText, "")
        viewModel.selectChannel("chan-ops")
        XCTAssertEqual(viewModel.inputText, "Hello everyone")
    }

    // MARK: - Real-time applyIncoming

    func testApplyIncomingForOpenChannelAppendsMessage() {
        viewModel.selectChannel("chan-ops")
        viewModel.applyIncoming(channelMessage(id: "m1", channelId: "chan-ops"))
        XCTAssertTrue(viewModel.messages.contains(where: { $0.id == "m1" }))
    }

    func testApplyIncomingIgnoresOtherChannels_BleedRegression() {
        viewModel.selectChannel("chan-ops")
        // A post for a different room must not enter the open timeline.
        viewModel.applyIncoming(channelMessage(id: "m2", channelId: "chan-dev"))
        XCTAssertFalse(viewModel.messages.contains(where: { $0.id == "m2" }))
    }

    func testApplyIncomingIgnoresMessageWithoutConversationId() {
        viewModel.selectChannel("chan-ops")
        let now = ISO8601DateFormatter().string(from: Date())
        let noConv = PersistentMessage(
            id: "m3", agentId: "raynor", recipient: "chan-ops", role: .agent,
            body: "x", deliveryStatus: .delivered, conversationId: nil,
            createdAt: now, updatedAt: now
        )
        viewModel.applyIncoming(noConv)
        XCTAssertFalse(viewModel.messages.contains(where: { $0.id == "m3" }))
    }

    func testApplyIncomingDeduplicatesById() {
        viewModel.selectChannel("chan-ops")
        let msg = channelMessage(id: "dup", channelId: "chan-ops")
        viewModel.applyIncoming(msg)
        viewModel.applyIncoming(msg)
        XCTAssertEqual(viewModel.messages.filter { $0.id == "dup" }.count, 1)
    }

    // MARK: - Members roster (adj-4wrro)

    func testInitialMembersEmpty() {
        XCTAssertTrue(viewModel.members.isEmpty)
    }

    func testLoadMembersPopulatesRoster() async {
        viewModel.selectChannel("chan-ops")
        MockURLProtocol.mockHandler = mockMembersList([
            memberJSON(memberId: "user", kind: "user", role: "owner"),
            memberJSON(memberId: "raynor", kind: "agent", role: "member"),
        ], channelId: "chan-ops")

        await viewModel.loadMembers()

        XCTAssertEqual(viewModel.members.count, 2)
        XCTAssertEqual(viewModel.members.first?.memberId, "user")
        XCTAssertEqual(viewModel.members.first?.memberKind, .user)
        XCTAssertEqual(viewModel.members.last?.memberId, "raynor")
        XCTAssertNil(viewModel.errorMessage)
    }

    // Regression (dead send button): membership was only tracked in-memory
    // (create/join), never hydrated from the server — so canSend stayed false
    // after an app restart or for channels created elsewhere. loadMembers()
    // must hydrate membership from the roster.
    func testLoadMembersHydratesMembershipEnablingCanSend() async {
        viewModel.selectChannel("chan-ops")
        viewModel.inputText = "rally point"
        XCTAssertFalse(viewModel.canSend) // not yet known to be a member

        MockURLProtocol.mockHandler = mockMembersList([
            memberJSON(memberId: "user", kind: "user", role: "owner"),
            memberJSON(memberId: "raynor", kind: "agent", role: "member"),
        ], channelId: "chan-ops")
        await viewModel.loadMembers()

        XCTAssertTrue(viewModel.isMember("chan-ops"))
        XCTAssertTrue(viewModel.canSend)
    }

    func testLoadMembersWithoutOperatorLeavesCanSendFalse() async {
        viewModel.selectChannel("chan-ops")
        viewModel.inputText = "hello"
        MockURLProtocol.mockHandler = mockMembersList([
            memberJSON(memberId: "raynor", kind: "agent", role: "member"),
        ], channelId: "chan-ops")
        await viewModel.loadMembers()

        XCTAssertFalse(viewModel.isMember("chan-ops"))
        XCTAssertFalse(viewModel.canSend)
    }

    /// A channel that an agent has made only has that agent in it.
    func testTheUserCanJoinToWrite() async {
        viewModel.selectChannel("chan-ops")
        XCTAssertFalse(viewModel.canJoin, "It isn't known yet")
        MockURLProtocol.mockHandler = mockMembersList([
            memberJSON(memberId: "raynor", kind: "agent", role: "owner"),
        ], channelId: "chan-ops")
        await viewModel.loadMembers()
        XCTAssertTrue(viewModel.canJoin)

        MockURLProtocol.mockHandler = mockJoin(resultingIn: [
            memberJSON(memberId: "raynor", kind: "agent", role: "owner"),
            memberJSON(memberId: "user", kind: "user", role: "member"),
        ])
        await viewModel.joinChannel("chan-ops")

        XCTAssertFalse(viewModel.canJoin)
        XCTAssertEqual(viewModel.members.map(\.memberId), ["raynor", "user"])
        XCTAssertNil(viewModel.errorMessage)
        viewModel.inputText = "Hello"
        XCTAssertTrue(viewModel.canSend)
    }

    /// The number in the list is from when the list was loaded.
    func testTheListCountsWhoHasJoinedSince() async {
        MockURLProtocol.mockHandler = mockChannelsList([
            channelJSON(id: "chan-ops", title: "ops", memberCount: 1),
            channelJSON(id: "chan-dev", title: "dev", memberCount: 1),
        ])
        await viewModel.loadChannels()
        viewModel.selectChannel("chan-ops")

        MockURLProtocol.mockHandler = mockJoin(resultingIn: [
            memberJSON(memberId: "user", kind: "user", role: "owner"),
            memberJSON(memberId: "raynor", kind: "agent", role: "member"),
        ])
        await viewModel.addMember(agentId: "raynor")

        XCTAssertEqual(viewModel.channels.map(\.memberCount), [2, 1])
        XCTAssertEqual(viewModel.selectedChannel?.memberCount, 2)
    }

    func testLoadMembersNoOpWhenNoChannelSelected() async {
        // No open channel → nothing to load, no network call, roster stays empty.
        await viewModel.loadMembers()
        XCTAssertTrue(viewModel.members.isEmpty)
        XCTAssertNil(viewModel.errorMessage)
    }

    func testLoadMembersSetsErrorOnFailure() async {
        viewModel.selectChannel("chan-ops")
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 404, code: "NOT_FOUND", message: "no channel"
        )
        await viewModel.loadMembers()
        XCTAssertNotNil(viewModel.errorMessage)
        XCTAssertTrue(viewModel.members.isEmpty)
    }

    func testLoadMembersIgnoresStaleResponseAfterChannelSwitch() async {
        // Guard the same race loadMessages guards: if the user switches channels
        // mid-flight, a late members payload for the old room must not land.
        viewModel.selectChannel("chan-ops")
        MockURLProtocol.mockHandler = { [weak viewModel] request in
            // Simulate the user navigating away before the response returns.
            Task { @MainActor in viewModel?.selectChannel("chan-dev") }
            return try self.mockMembersList([
                self.memberJSON(memberId: "raynor", kind: "agent", role: "member")
            ], channelId: "chan-ops")(request)
        }
        await viewModel.loadMembers()
        // The roster must not show chan-ops members now that chan-dev is open.
        XCTAssertTrue(viewModel.members.isEmpty)
    }

    // MARK: - addMember (adj-4wrro)

    func testAddMemberJoinsAgentAndReloadsRoster() async {
        viewModel.selectChannel("chan-ops")
        MockURLProtocol.mockHandler = mockJoin(resultingIn: [
            memberJSON(memberId: "user", kind: "user", role: "owner"),
            memberJSON(memberId: "raynor", kind: "agent", role: "member"),
        ])

        await viewModel.addMember(agentId: "raynor")

        XCTAssertTrue(viewModel.members.contains(where: { $0.memberId == "raynor" }))
        XCTAssertNil(viewModel.errorMessage)
    }

    func testAddMemberSendsAgentMemberKindInJoinBody() async {
        viewModel.selectChannel("chan-ops")
        var capturedJoinBody: Data?
        MockURLProtocol.mockHandler = { request in
            let path = request.url?.path ?? ""
            if request.httpMethod == "POST", path.hasSuffix("/join") {
                capturedJoinBody = MockURLProtocol.getBodyData(from: request)
                return try self.mockActionAck()(request)
            }
            return try self.mockMembersList([], channelId: "chan-ops")(request)
        }

        await viewModel.addMember(agentId: "kerrigan")

        let body = try? XCTUnwrap(capturedJoinBody)
        let obj = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? nil
        XCTAssertEqual(obj?["memberId"] as? String, "kerrigan")
        // An added agent MUST join as an agent, never as the user.
        XCTAssertEqual(obj?["memberKind"] as? String, "agent")
    }

    func testAddMemberNoOpWhenNoChannelSelected() async {
        await viewModel.addMember(agentId: "raynor")
        XCTAssertTrue(viewModel.members.isEmpty)
        XCTAssertNil(viewModel.errorMessage)
    }

    func testAddMemberSetsErrorOnJoinFailure() async {
        viewModel.selectChannel("chan-ops")
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 404, code: "NOT_FOUND", message: "no channel"
        )
        await viewModel.addMember(agentId: "raynor")
        XCTAssertNotNil(viewModel.errorMessage)
        XCTAssertFalse(viewModel.members.contains(where: { $0.memberId == "raynor" }))
    }

    // MARK: - Helpers

    private func memberJSON(memberId: String, kind: String, role: String) -> [String: Any] {
        [
            "conversationId": "chan-ops",
            "memberId": memberId,
            "memberKind": kind,
            "role": role,
            "joinedAt": "2026-05-29 12:00:00",
            "lastReadAt": NSNull(),
        ]
    }

    private func mockMembersList(_ members: [[String: Any]], channelId: String) -> MockURLProtocol.MockHandler {
        MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": ["members": members, "total": members.count],
            "timestamp": "2026-05-29T12:00:00.000Z"
        ])
    }

    /// Answers the request to join, and the one for the members after it.
    private func mockJoin(resultingIn members: [[String: Any]]) -> MockURLProtocol.MockHandler {
        { request in
            if request.httpMethod == "POST", request.url?.path.hasSuffix("/join") == true {
                return try self.mockActionAck()(request)
            }
            return try self.mockMembersList(members, channelId: "chan-ops")(request)
        }
    }

    private func channelMessage(
        id: String, channelId: String, at time: String = "2026-12-15T10:00:00Z"
    ) -> PersistentMessage {
        PersistentMessage(
            id: id, agentId: "raynor", recipient: channelId, role: .agent,
            body: "hi", deliveryStatus: .delivered, conversationId: channelId,
            createdAt: time, updatedAt: time
        )
    }

    private func channelJSON(id: String, title: String, memberCount: Int?) -> [String: Any] {
        var obj: [String: Any] = [
            "id": id,
            "kind": "channel",
            "title": title,
            "archived": false,
            "createdAt": "2026-05-29 12:00:00",
            "updatedAt": "2026-05-29 12:00:00",
        ]
        if let memberCount { obj["memberCount"] = memberCount }
        return obj
    }

    private func mockChannelsList(_ channels: [[String: Any]]) -> MockURLProtocol.MockHandler {
        MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": ["channels": channels, "total": channels.count],
            "timestamp": "2026-05-29T12:00:00.000Z"
        ])
    }

    private func mockActionAck() -> MockURLProtocol.MockHandler {
        MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": ["success": true],
            "timestamp": "2026-05-29T12:00:00.000Z"
        ])
    }

    private func createMockAPIClient() -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockURLProtocol.self]
        let apiConfig = APIClientConfiguration(baseURL: URL(string: "http://test.local/api")!)
        return APIClient(configuration: apiConfig, urlSessionConfiguration: config)
    }
}
