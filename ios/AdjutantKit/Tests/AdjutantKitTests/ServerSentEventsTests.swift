import XCTest
@testable import AdjutantKit

final class ServerSentEventsTests: XCTestCase {

    private func events(in text: String) async -> [ServerSentEvent] {
        let bytes = AsyncStream<UInt8> { continuation in
            text.utf8.forEach { continuation.yield($0) }
            continuation.finish()
        }
        var events: [ServerSentEvent] = []
        do {
            for try await event in ServerSentEvents(bytes) { events.append(event) }
        } catch {
            XCTFail("Reading from memory cannot fail: \(error)")
        }
        return events
    }

    /// Copied from the server's stream.
    private static let stream = """
    event: connected
    data: {"seq":124,"serverTime":"2026-12-15T21:15:18.357Z"}

    id: 125
    event: task_update
    data: {"id":"T-153","projectId":"0e578d15","title":"SSE probe","status":"todo","action":"created"}

    id: 126
    event: task_update
    data: {"id":"T-153","projectId":"0e578d15","deletedIds":["T-153"],"action":"deleted"}


    """

    func testEachBlankLineEndsAnEvent() async {
        let events = await events(in: Self.stream)

        XCTAssertEqual(events.map(\.event), ["connected", "task_update", "task_update"])
        XCTAssertTrue(events[1].data.hasPrefix("{\"id\":\"T-153\""))
    }

    func testAnUnfinishedEventIsNotDelivered() async {
        let events = await events(in: "event: task_update\ndata: {}\n")

        XCTAssertEqual(events, [])
    }

    func testHeartbeatCommentsAreNotEvents() async {
        let events = await events(in: ": heartbeat\n\n: heartbeat\n\n")

        XCTAssertEqual(events, [])
    }

    func testAnEventWithoutDataIsDropped() async {
        let events = await events(in: "event: task_update\n\n")

        XCTAssertEqual(events, [])
    }

    func testAnEventWithoutANameIsAMessage() async {
        let events = await events(in: "data: hello\n\n")

        XCTAssertEqual(events, [ServerSentEvent(event: "message", data: "hello")])
    }

    func testSeveralDataLinesAreJoined() async {
        let events = await events(in: "data: one\ndata: two\n\n")

        XCTAssertEqual(events.map(\.data), ["one\ntwo"])
    }

    func testWindowsLineEndingsWork() async {
        let events = await events(in: "event: task_update\r\ndata: {}\r\n\r\n")

        XCTAssertEqual(events, [ServerSentEvent(event: "task_update", data: "{}")])
    }

    /// Bytes arrive one at a time, so a character must not be decoded before it is complete.
    func testCharactersOfSeveralBytesSurvive() async {
        let events = await events(in: "data: todo → in progress 🚀\n\n")

        XCTAssertEqual(events.map(\.data), ["todo → in progress 🚀"])
    }

    func testNothingLeaksFromOneEventIntoTheNext() async {
        let events = await events(in: "event: task_update\ndata: a\n\ndata: b\n\n")

        XCTAssertEqual(events.last, ServerSentEvent(event: "message", data: "b"))
    }
}
