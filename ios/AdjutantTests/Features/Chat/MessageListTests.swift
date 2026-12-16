import AdjutantKit
import SwiftUI
import XCTest
@testable import AdjutantUI

/// Shows the real list in a window and looks where the messages are. Where a list stands only comes
/// out on the screen, because messages get their real height when they come into sight.
@MainActor
final class MessageListTests: XCTestCase {
    private let chat = Chat()
    private var window: UIWindow!

    override func setUp() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ChatScreen(chat: chat))
        window.makeKeyAndVisible()
        await settle()
    }

    override func tearDown() async throws {
        window.isHidden = true
        window = nil
    }

    func testAChatOpensAtItsNewestMessage() async throws {
        chat.messages = messages(1...50)
        await settle()

        try assertNewestMessageIsAtTheEnd()
    }

    /// The first time there is nothing to show at first, later the messages that were kept. Then
    /// the server answers.
    func testTheNextChatOpensThereToo() async throws {
        var kept: [String: [PersistentMessage]] = [:]
        for (name, count) in [("raynor", 50), ("kerrigan", 31), ("nova", 8), ("raynor", 50), ("kerrigan", 32), ("nova", 9)] {
            chat.name = name
            chat.messages = kept[name] ?? []
            try await Task.sleep(nanoseconds: 60_000_000)
            chat.messages = messages(1...count, in: name)
            kept[name] = chat.messages.suffix(30)
            await settle()

            try assertNewestMessageIsAtTheEnd("\(name), \(count) messages")
        }
    }

    func testANewMessageComesIntoSight() async throws {
        chat.messages = messages(1...50)
        await settle()

        for number in 51...55 {
            chat.messages += messages(number...number)
            await settle()

            try assertNewestMessageIsAtTheEnd("message \(number)")
        }
    }

    func testWhoeverReadsOlderMessagesIsLeftAlone() async throws {
        chat.messages = messages(1...50)
        await settle()
        try await scroll(by: -900)
        let reading = try messageInTheMiddle()
        let before = try XCTUnwrap(chat.frames[reading])

        chat.messages += messages(51...53)
        await settle()

        let after = try XCTUnwrap(chat.frames[reading])
        XCTAssertEqual(after.minY, before.minY, accuracy: 1)
    }

    func testYouSeeWhatYouSendAlsoAfterReadingOlderMessages() async throws {
        chat.messages = messages(1...50)
        await settle()
        try await scroll(by: -900)

        chat.messages.append(PersistentMessage(
            id: "sent", agentId: "user", recipient: "nova", role: .user, body: "Go ahead.",
            deliveryStatus: .sending, createdAt: "2026-12-15T18:00:00Z", updatedAt: "2026-12-15T18:00:00Z"
        ))
        await settle()

        try assertNewestMessageIsAtTheEnd()
    }

    func testOlderMessagesDontMoveTheReader() async throws {
        chat.older = messages(1...50)
        chat.messages = messages(51...100)
        await settle()
        try list.contentOffset = .zero
        await settle()

        let place = try XCTUnwrap(chat.frames["nova-51"], "the older messages came before this one")
        XCTAssertEqual(chat.messages.count, 100)
        XCTAssertEqual(place.minY, try list.convert(list.bounds, to: nil).minY, accuracy: 60)
    }

    func testTheKeyboardDoesntCoverTheNewestMessage() async throws {
        chat.messages = messages(1...50)
        await settle()

        for height: CGFloat in [320, 600, 320] {
            chat.height = height
            await settle()

            try assertNewestMessageIsAtTheEnd("\(height) points high")
        }
    }

    // MARK: - Helpers

    private func settle() async {
        try? await Task.sleep(nanoseconds: 900_000_000)
    }

    /// The outermost one. Code blocks scroll, too.
    private var list: UIScrollView {
        get throws {
            var views: [UIView] = [window]
            while !views.isEmpty {
                let view = views.removeFirst()
                if let list = view as? UIScrollView { return list }
                views += view.subviews
            }
            throw XCTSkip("There is no list")
        }
    }

    private func scroll(by distance: CGFloat) async throws {
        let list = try self.list
        // In steps, as a finger does it
        for _ in 1...10 {
            list.contentOffset.y = max(0, list.contentOffset.y + distance / 10)
            try await Task.sleep(nanoseconds: 30_000_000)
        }
        await settle()
    }

    private func messageInTheMiddle() throws -> String {
        let list = try self.list
        let middle = list.convert(list.bounds, to: nil).midY
        return try XCTUnwrap(chat.frames.first { $0.value.minY <= middle && middle <= $0.value.maxY + 20 }?.key)
    }

    private func assertNewestMessageIsAtTheEnd(
        _ when: String = "", file: StaticString = #filePath, line: UInt = #line
    ) throws {
        let list = try self.list
        let end = list.convert(list.bounds, to: nil).maxY
        let newest = try XCTUnwrap(chat.messages.last?.id)
        let frame = try XCTUnwrap(chat.frames[newest], "\(when): not in sight at all", file: file, line: line)
        let gap = end - frame.maxY
        XCTAssertTrue((0...30).contains(gap), "\(when): \(gap) points from the end", file: file, line: line)
    }

    /// Short and long ones, with lists, tables and code, from both sides.
    private func messages(_ numbers: ClosedRange<Int>, in chat: String = "nova") -> [PersistentMessage] {
        let bodies = [
            "Done.",
            "The tests pass, and the page is online. I'll look at the prices next, because two of them seem wrong.",
            "**What changed**\n- The till opens faster\n- A receipt has the address of the shop\n\n> It takes 2 seconds now.",
            "This is how I tested it:\n\n```\nname   price\nmilk   1.20\nbread  2.80\n```\n\nShall I put it online?",
            "| Database | Writes |\n|---|---|\n| SQLite | 1,900 |\n| Postgres | 7,400 |",
            String(repeating: "The queue reaches the door between 12 and 1, and people leave. ", count: 8),
            "ok",
        ]
        return numbers.map { number in
            let time = ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: 1_797_300_000 + Double(number) * 60))
            let isMine = number % 3 == 0
            return PersistentMessage(
                id: "\(chat)-\(number)", agentId: isMine ? "user" : chat, recipient: isMine ? chat : "user",
                role: isMine ? .user : .agent, body: bodies[number % bodies.count], deliveryStatus: .delivered,
                createdAt: time, updatedAt: time
            )
        }
    }
}

@MainActor
private final class Chat: ObservableObject {
    @Published var name = "nova"
    @Published var messages: [PersistentMessage] = []
    @Published var older: [PersistentMessage] = []
    @Published var height: CGFloat = 600
    /// Where the messages are that are in sight, in the window.
    var frames: [String: CGRect] = [:]

    func loadOlder() async {
        try? await Task.sleep(nanoseconds: 100_000_000)
        messages = older + messages
        older = []
    }
}

private struct ChatScreen: View {
    @ObservedObject var chat: Chat

    var body: some View {
        MessageList(
            messages: chat.messages,
            hasLoaded: true,
            isLoading: false,
            hasOlder: !chat.older.isEmpty,
            isLoadingOlder: false,
            loadOlder: { await chat.loadOlder() },
            refresh: {},
            bubble: { message, group in
                ChatBubble(
                    message: message,
                    isOutgoing: message.isFromUser,
                    isFirstInGroup: group.isFirstInGroup,
                    isLastInGroup: group.isLastInGroup,
                    onPlay: {},
                    onStop: {}
                )
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { chat.frames[message.id] = $0 }
                .onDisappear { chat.frames[message.id] = nil }
            },
            emptyChat: { Text(verbatim: "Nothing yet") }
        )
        .id(chat.name)
        .frame(height: chat.height)
    }
}
