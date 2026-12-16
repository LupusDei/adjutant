import AdjutantKit
import XCTest
@testable import AdjutantUI

/// The direct chats with the agents.
@MainActor
final class ChatViewModelTests: XCTestCase {
    private let server = ChatServerStub()
    private let live = LiveConnectionStub()
    private lazy var chat = ChatViewModel.sample(server: server, live: live)

    private var ids: [String] { chat.messages.map(\.id) }

    /// Opens the screen, with a live connection.
    private func openChat(with agent: String) async {
        await chat.setRecipient(agent)?.value
        chat.onAppear()
        await live.connect()
        await waitUntil { self.chat.hasLoaded && self.chat.hasLoadedRecipients }
    }

    // MARK: - Choosing a chat

    func testShowsTheMessagesWithTheChosenAgent() async {
        server.messages = [
            .sample("m1", from: "raynor", at: "2026-12-15T10:00:00Z"),
            .sample("m2", from: "nova", at: "2026-12-15T10:01:00Z"),
            .sample("m3", from: "user", to: "raynor", at: "2026-12-15T10:02:00Z"),
        ]

        await chat.setRecipient("raynor")?.value

        XCTAssertEqual(ids, ["m1", "m3"])
        XCTAssertTrue(chat.hasLoaded)
        XCTAssertFalse(chat.hasMoreHistory)
        XCTAssertEqual(chat.recipientDisplayName, "RAYNOR")
    }

    func testAnAnswerForTheChatBeforeIsIgnored() async {
        server.messages = [.sample("m1", from: "raynor"), .sample("m2", from: "nova")]
        server.gate.lock()
        let first = chat.setRecipient("raynor")
        await waitUntil { self.server.requests.count == 1 }

        let second = chat.setRecipient("nova")
        server.gate.unlock()
        await first?.value
        await second?.value

        XCTAssertEqual(ids, ["m2"])
    }

    func testOpensTheFirstAgentAtTheVeryFirstVisit() async {
        server.agents = [.sample("nova"), .sample("raynor")]
        server.messages = [.sample("m1", from: "nova")]

        chat.onAppear()

        await waitUntil { self.ids == ["m1"] }
        XCTAssertEqual(chat.selectedRecipient, "nova")
    }

    func testOpensTheChatFromLastTime() async {
        server.agents = [.sample("nova"), .sample("raynor")]
        server.messages = [.sample("m1", from: "raynor")]
        chat = .sample(server: server, live: live, recipient: "raynor")

        chat.onAppear()

        await waitUntil { self.ids == ["m1"] && self.chat.hasLoadedRecipients }
        XCTAssertEqual(chat.selectedRecipient, "raynor")
    }

    func testOnlyLeavesTheChatFromLastTimeIfNobodyHasWrittenInItAndTheAgentIsGone() async {
        server.agents = [.sample("nova")]
        chat = .sample(server: server, live: live, recipient: "raynor")
        chat.onAppear()
        await waitUntil { self.chat.selectedRecipient == "nova" }

        server.messages = [.sample("m1", from: "raynor")]
        chat = .sample(server: server, live: live, recipient: "raynor")
        chat.onAppear()
        await waitUntil { self.chat.hasLoadedRecipients && self.ids == ["m1"] }
        XCTAssertEqual(chat.selectedRecipient, "raynor")
        XCTAssertNil(chat.recipient)
    }

    func testStaysInAChosenChatWithAnAgentThatIsGone() async {
        server.agents = [.sample("nova")]

        await openChat(with: "raynor")

        XCTAssertEqual(chat.selectedRecipient, "raynor")
    }

    func testKeepsWhatTheUserIsWritingInEachChat() {
        chat.setRecipient("raynor")
        chat.inputText = "Print the"
        chat.attachments.add(.sample)

        chat.setRecipient("nova")
        XCTAssertEqual(chat.inputText, "")
        XCTAssertTrue(chat.attachments.isEmpty)
        chat.inputText = "Hello"

        chat.setRecipient("raynor")
        XCTAssertEqual(chat.inputText, "Print the")
        XCTAssertEqual(chat.attachments.count, 1)
    }

    // MARK: - Reading

    func testShowsTheMessagesFromLastTimeWhileTheyLoad() async {
        let cache = ResponseCache()
        chat = .sample(server: server, live: live, cache: cache)
        cache.updateChatMessages(
            [
                .sample("m1", from: "raynor"),
                // Older versions of the app kept these, too.
                .sample("m2", from: "nova"),
                .sample("local-1", from: "user", to: "raynor"),
            ],
            forAgent: "raynor"
        )
        server.messages = [.sample("m1", from: "raynor"), .sample("m3", from: "raynor", at: "2026-12-15T11:00:00Z")]

        let loading = chat.setRecipient("raynor")
        XCTAssertEqual(ids, ["m1"])
        XCTAssertFalse(chat.hasLoaded)

        await loading?.value
        XCTAssertEqual(ids, ["m1", "m3"])
        XCTAssertEqual(cache.chatMessages(forAgent: "raynor").map(\.id), ["m1", "m3"])
    }

    func testLoadsOlderMessages() async {
        server.messages = (1...120).map {
            .sample("m\($0)", from: "raynor", at: String(format: "2026-12-15T10:%02d:%02dZ", $0 / 60, $0 % 60))
        }
        await chat.setRecipient("raynor")?.value
        XCTAssertEqual(ids, (71...120).map { "m\($0)" })
        XCTAssertTrue(chat.hasMoreHistory)

        await chat.loadMoreHistory()
        XCTAssertEqual(ids, (21...120).map { "m\($0)" })

        await chat.loadMoreHistory()
        XCTAssertEqual(ids, (1...120).map { "m\($0)" })
        XCTAssertFalse(chat.hasMoreHistory)

        await chat.refresh()
        XCTAssertEqual(ids.count, 120)
    }

    func testAddsWhatComesInLive() async {
        server.messages = [.sample("m1", from: "raynor")]
        await openChat(with: "raynor")

        let message = PersistentMessage.sample("m2", from: "raynor", at: "2026-12-15T10:05:00Z")
        live.receive(message)
        live.receive(message)

        XCTAssertEqual(ids, ["m1", "m2"])
    }

    func testWhatOtherAgentsWriteStaysOutOfTheChat() async {
        await openChat(with: "raynor")

        live.receive(.sample("m1", from: "nova"))
        live.receive(.sample("m2", from: "nova", to: "raynor"))
        live.receive(PersistentMessage(
            id: "m3", agentId: "raynor", recipient: "user", role: .agent, body: "To all",
            conversationId: "a-channel", createdAt: "2026-12-15T10:00:00Z", updatedAt: "2026-12-15T10:00:00Z"
        ))

        XCTAssertEqual(ids, [])
    }

    func testLoadsWhatCameInWhileTheConnectionWasDown() async {
        server.messages = [.sample("m1", from: "raynor")]
        await openChat(with: "raynor")
        live.lose()
        await waitUntil { self.server.requests.filter { $0.hasPrefix("GET /conversations") }.count >= 4 }

        server.messages.append(.sample("m2", from: "raynor", at: "2026-12-15T10:05:00Z"))
        await live.connect()

        await waitUntil { self.ids == ["m1", "m2"] }
    }

    // MARK: - Unread messages

    func testCountsUnreadMessagesOfTheAgentsInTheList() async {
        server.agents = [.sample("raynor"), .sample("nova")]
        server.unread = ["nova": 3, "gone": 5]

        await openChat(with: "raynor")

        await waitUntil { self.chat.unreadCounts["nova"] == 3 }
        await waitUntil { AppState.shared.unreadMailCount == 3 }
    }

    func testAMessageFromAnotherAgentIsUnread() async {
        server.agents = [.sample("raynor"), .sample("nova")]
        await openChat(with: "raynor")
        XCTAssertNil(chat.unreadCounts["nova"])

        server.unread = ["nova": 1]
        live.receive(.sample("m1", from: "nova"))

        await waitUntil { self.chat.unreadCounts["nova"] == 1 }
    }

    func testWhatTheUserSeesIsRead() async {
        server.agents = [.sample("raynor")]
        server.unread = ["raynor": 1]
        server.messages = [.sample("m1", from: "raynor", status: .delivered)]

        await openChat(with: "raynor")

        await waitUntil { self.server.unread.isEmpty }
        XCTAssertEqual(server.parameters(of: "PATCH /messages/read-all"), [["agentId": "raynor"]])
        await waitUntil { self.chat.unreadCounts.isEmpty }
    }

    func testNothingIsReadWhileTheChatIsNotOnScreen() async {
        server.messages = [.sample("m1", from: "raynor", status: .delivered)]

        await chat.setRecipient("raynor")?.value
        try? await Task.sleep(nanoseconds: 700_000_000)

        XCTAssertFalse(server.requests.contains("PATCH /messages/read-all"))
    }

    // MARK: - Writing

    func testSendsAMessage() async {
        await chat.setRecipient("raynor")?.value
        XCTAssertFalse(chat.canSend)
        chat.inputText = "  Print the receipt \n"
        XCTAssertTrue(chat.canSend)

        await chat.sendMessage()

        XCTAssertEqual(server.sent, [.init(to: "raynor", body: "Print the receipt", attachmentIds: nil)])
        XCTAssertEqual(chat.inputText, "")
        XCTAssertEqual(ids, ["sent-1"])
        XCTAssertEqual(chat.messages[0].deliveryStatus, .delivered)
    }

    func testShowsAMessageBeforeItHasArrived() async {
        await chat.setRecipient("raynor")?.value
        server.gate.lock()
        chat.inputText = "Print the receipt"
        let sending = Task { await chat.sendMessage() }

        await waitUntil { self.chat.messages.first?.deliveryStatus == .sending }
        XCTAssertEqual(chat.messages.map(\.body), ["Print the receipt"])
        XCTAssertEqual(chat.inputText, "")

        server.gate.unlock()
        await sending.value
        XCTAssertEqual(ids, ["sent-1"])
    }

    /// The server sends it to all clients before it answers the one that has sent it.
    func testAMessageThatComesBackLiveIsShownOnce() async {
        await openChat(with: "raynor")
        server.gate.lock()
        chat.inputText = "Print the receipt"
        let sending = Task { await chat.sendMessage() }
        await waitUntil { self.chat.messages.count == 1 }

        let now = ISO8601DateFormatter().string(from: Date())
        live.receive(.sample("sent-1", from: "user", to: "raynor", "Print the receipt", at: now))
        XCTAssertEqual(ids, ["sent-1"])

        server.gate.unlock()
        await sending.value
        XCTAssertEqual(ids, ["sent-1"])
    }

    func testMessagesArriveInTheOrderInWhichTheyWereWritten() async {
        await chat.setRecipient("raynor")?.value
        server.gate.lock()
        var sending: [Task<Void, Never>] = []
        for text in ["one", "two", "three"] {
            chat.inputText = text
            sending.append(Task { await chat.sendMessage() })
            await waitUntil { self.chat.inputText.isEmpty }
        }
        XCTAssertEqual(chat.messages.map(\.body), ["one", "two", "three"])
        server.gate.unlock()
        for task in sending { await task.value }

        XCTAssertEqual(server.sent.map(\.body), ["one", "two", "three"])
        XCTAssertEqual(chat.messages.map(\.body), ["one", "two", "three"])
    }

    func testAMessageThatCantBeSentStaysUntilItIsSentOrDeleted() async {
        await chat.setRecipient("raynor")?.value
        server.isDown = true
        chat.inputText = "Print the receipt"
        await chat.sendMessage()
        chat.inputText = "And the bill"
        await chat.sendMessage()

        XCTAssertEqual(chat.messages.map(\.deliveryStatus), [.failed, .failed])
        XCTAssertNil(chat.errorMessage, "The bubble and the banner say it already")

        server.isDown = false
        await chat.retry(chat.messages[0])
        XCTAssertEqual(server.sent.map(\.body), ["Print the receipt"])

        chat.discard(chat.messages[1])
        XCTAssertEqual(ids, ["sent-1"])
    }

    func testSaysWhyAMessageWasRefused() async {
        await chat.setRecipient("raynor")?.value
        server.failure = (400, "The message is too long")
        chat.inputText = "A very long message"

        await chat.sendMessage()

        XCTAssertEqual(chat.messages.map(\.deliveryStatus), [.failed])
        XCTAssertEqual(chat.errorMessage, "The message is too long")
    }

    func testAMessageGoesToTheChatInWhichItWasWritten() async {
        await chat.setRecipient("raynor")?.value
        server.gate.lock()
        chat.inputText = "Print the receipt"
        let sending = Task { await chat.sendMessage() }
        await waitUntil { self.chat.messages.count == 1 }

        let loading = chat.setRecipient("nova")
        server.gate.unlock()
        await sending.value
        await loading?.value

        XCTAssertEqual(server.sent.map(\.to), ["raynor"])
        XCTAssertEqual(ids, [])
    }

    func testSendsPictures() async {
        await chat.setRecipient("raynor")?.value
        chat.attachments.add(.sample)
        chat.attachments.add(.sample)
        XCTAssertTrue(chat.canSend, "A picture needs no text")

        await chat.sendMessage()

        XCTAssertEqual(server.sent, [.init(to: "raynor", body: "", attachmentIds: ["upload-1", "upload-2"])])
        XCTAssertTrue(chat.attachments.isEmpty)
        XCTAssertEqual(chat.messages[0].imageAttachments.map(\.id), ["upload-1", "upload-2"])
        XCTAssertNotNil(AttachmentImageLoader.cachedData(for: "upload-1"), "It needn't be downloaded again")
    }

    func testUnsentMessagesSurviveARelaunch() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: file) }
        chat = .sample(server: server, outbox: Outbox(file: file), recipient: "raynor")
        server.isDown = true
        chat.inputText = "Print the receipt"
        await chat.sendMessage()

        server.isDown = false
        chat = .sample(server: server, outbox: Outbox(file: file), recipient: "raynor")

        XCTAssertEqual(chat.messages.map(\.body), ["Print the receipt"])
        await chat.retry(try XCTUnwrap(chat.messages.first))
        XCTAssertEqual(server.sent.map(\.body), ["Print the receipt"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    // MARK: - Connection

    func testSaysWhenAdjutantCantBeReached() async {
        server.messages = [.sample("m1", from: "raynor")]
        server.isDown = true
        XCTAssertEqual(chat.connectionState, .connecting)

        await chat.setRecipient("raynor")?.value
        XCTAssertEqual(chat.connectionState, .disconnected)
        XCTAssertFalse(chat.hasLoaded)
        XCTAssertNil(chat.errorMessage)

        server.isDown = false
        await chat.refresh()
        XCTAssertEqual(chat.connectionState, .connected)
        XCTAssertEqual(chat.communicationMethod, .http)
        XCTAssertEqual(ids, ["m1"])
    }

    func testShowsTheLiveConnection() async {
        await openChat(with: "raynor")
        XCTAssertEqual(chat.connectionState, .connected)
        XCTAssertEqual(chat.communicationMethod, .websocket)

        server.isDown = true
        live.lose()

        await waitUntil { self.chat.connectionState == .disconnected }
        XCTAssertEqual(chat.communicationMethod, .http)
    }

    func testAsksAgainAfterRetry() async {
        server.isDown = true
        chat = .sample(server: server, live: live, recipient: "raynor")
        chat.onAppear()
        await waitUntil { self.chat.connectionState == .disconnected }

        server.isDown = false
        server.messages = [.sample("m1", from: "raynor")]
        chat.reconnect()

        XCTAssertEqual(live.clients.count, 2)
        await waitUntil { self.ids == ["m1"] }
        XCTAssertEqual(chat.connectionState, .connected)
    }

    func testOtherErrorsAreShown() async {
        server.failure = (500, "The database is locked")

        await chat.setRecipient("raynor")?.value

        XCTAssertEqual(chat.errorMessage, "The database is locked")
        XCTAssertEqual(chat.connectionState, .connected)
    }

    // MARK: - Search

    func testSearchesTheOpenChat() async {
        server.messages = [
            .sample("m1", from: "raynor", "The receipt is printed"),
            .sample("m2", from: "raynor", "Good morning"),
            .sample("m3", from: "nova", "Which receipt?"),
        ]
        await chat.setRecipient("raynor")?.value
        chat.searchQuery = "rec"
        chat.performSearch()
        XCTAssertTrue(chat.isSearching)
        chat.searchQuery = "receipt"
        chat.performSearch()

        await waitUntil { !self.chat.isSearching }
        XCTAssertEqual(chat.searchResults?.map(\.id), ["m1"])
        XCTAssertEqual(server.parameters(of: "GET /messages/search").map { $0["q"] }, ["receipt"])

        chat.clearSearch()
        XCTAssertNil(chat.searchResults)
    }

    func testSaysWhenSearchingFails() async {
        await chat.setRecipient("raynor")?.value
        server.isDown = true
        chat.searchQuery = "receipt"

        chat.performSearch()

        await waitUntil { self.chat.searchError != nil }
        XCTAssertFalse(chat.isSearching)
        XCTAssertNil(chat.searchResults)
    }
}

private extension PendingAttachment {
    static var sample: PendingAttachment {
        PendingAttachment(data: Data([0x89, 0x50, 0x4E, 0x47, 1]), filename: "shot.png", mimeType: "image/png")
    }
}
