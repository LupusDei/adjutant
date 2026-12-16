import XCTest
@testable import AdjutantKit

final class MessageTimelineTests: XCTestCase {
    /// `second` counts from 10:00:00, in the server's format.
    private func message(_ id: String, _ second: Int) -> PersistentMessage {
        let time = String(format: "2026-12-15 10:%02d:%02d", second / 60, second % 60)
        return PersistentMessage(id: id, agentId: "raynor", role: .agent, body: id, createdAt: time, updatedAt: time)
    }

    private func page(_ messages: [PersistentMessage], hasMore: Bool = false) -> MessagesListResponse {
        MessagesListResponse(items: messages, total: messages.count, hasMore: hasMore)
    }

    private func ids(_ timeline: MessageTimeline) -> [String] {
        timeline.messages.map(\.id)
    }

    func testFirstPage() {
        var timeline = MessageTimeline()

        timeline.update(with: page([message("a", 1), message("b", 2)], hasMore: true))

        XCTAssertEqual(ids(timeline), ["a", "b"])
        XCTAssertTrue(timeline.hasOlder)
    }

    func testKeepsOlderMessagesThatWereLoadedBefore() {
        var timeline = MessageTimeline()
        timeline.update(with: page([message("c", 3), message("d", 4)], hasMore: true))
        timeline.prepend(page([message("a", 1), message("b", 2)]), before: message("c", 3))
        XCTAssertFalse(timeline.hasOlder)

        timeline.update(with: page([message("d", 4), message("e", 5)], hasMore: true))

        XCTAssertEqual(ids(timeline), ["a", "b", "c", "d", "e"])
        XCTAssertFalse(timeline.hasOlder, "The beginning is loaded already.")
    }

    /// Otherwise the messages in between would be missing, and nobody could tell.
    func testStartsOverWhenTheLatestMessagesDoNotFollowOn() {
        var timeline = MessageTimeline([message("a", 1), message("b", 2)])

        timeline.update(with: page([message("x", 50), message("y", 51)], hasMore: true))

        XCTAssertEqual(ids(timeline), ["x", "y"])
        XCTAssertTrue(timeline.hasOlder)
    }

    func testKeepsWhatCameInWhileTheServerWasAnswering() {
        var timeline = MessageTimeline([message("a", 1)])
        timeline.add(message("c", 2))

        timeline.update(with: page([message("a", 1), message("b", 2)]))

        XCTAssertEqual(ids(timeline), ["a", "b", "c"])
    }

    func testDropsWhatTheServerDoesNotHave() {
        var timeline = MessageTimeline([message("gone", 1), message("a", 2)])

        timeline.update(with: page([message("a", 2)], hasMore: false))
        XCTAssertEqual(ids(timeline), ["a"])

        timeline.update(with: page([]))
        XCTAssertEqual(ids(timeline), [])
    }

    /// What is kept from an earlier visit is only the end of the conversation.
    func testKeptMessagesMayHaveOlderOnes() {
        XCTAssertFalse(MessageTimeline().hasOlder)
        var timeline = MessageTimeline([message("a", 1), message("b", 2), message("c", 3)])
        XCTAssertTrue(timeline.hasOlder)

        timeline.update(with: page([message("b", 2), message("c", 3)], hasMore: true))

        XCTAssertEqual(ids(timeline), ["a", "b", "c"])
        XCTAssertTrue(timeline.hasOlder)
    }

    func testTakesOverChanges() {
        var timeline = MessageTimeline([message("a", 1)])
        let read = PersistentMessage(
            id: "a", agentId: "raynor", role: .agent, body: "a", deliveryStatus: .read,
            createdAt: "2026-12-15 10:00:01", updatedAt: "2026-12-15 10:00:09"
        )

        timeline.update(with: page([read]))

        XCTAssertEqual(timeline.messages, [read])
    }

    func testIgnoresOlderMessagesThatNoLongerFollowOn() {
        var timeline = MessageTimeline([message("c", 3)])
        timeline.update(with: page([message("x", 50)], hasMore: true))

        timeline.prepend(page([message("a", 1), message("b", 2)]), before: message("c", 3))

        XCTAssertEqual(ids(timeline), ["x"])
        XCTAssertTrue(timeline.hasOlder)
    }

    func testAddsEachLiveMessageOnce() {
        var timeline = MessageTimeline([message("a", 1)])

        XCTAssertTrue(timeline.add(message("b", 2)))
        XCTAssertFalse(timeline.add(message("b", 2)))

        XCTAssertEqual(ids(timeline), ["a", "b"])
    }

    func testPutsALateMessageWhereItBelongs() {
        var timeline = MessageTimeline([message("a", 1), message("c", 3)])

        timeline.add(message("b", 2))
        timeline.add(message("also c", 3))
        timeline.add(message("first", 0))

        XCTAssertEqual(ids(timeline), ["first", "a", "b", "c", "also c"])
    }
}
