import XCTest
@testable import AdjutantKit

final class OutboxTests: XCTestCase {
    private var file: URL!
    private let noon = ServerTime.date(from: "2026-12-15 12:00:00")!
    private let picture = PendingAttachment(data: Data([1, 2, 3]), filename: "door.png", mimeType: "image/png")

    override func setUp() {
        file = FileManager.default.temporaryDirectory.appendingPathComponent("outbox-\(UUID().uuidString).json")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: file)
    }

    /// A message of the user's, as the server has it.
    private func arrived(_ text: String, to agent: String = "raynor", at time: String, pictures: Int = 0) -> PersistentMessage {
        PersistentMessage(
            id: UUID().uuidString, agentId: "user", recipient: agent, role: .user, body: text,
            createdAt: time, updatedAt: time,
            attachments: (0..<pictures).map {
                MessageAttachment(id: "\($0)", filename: "door.png", mimeType: "image/png", sizeBytes: 3, createdAt: time)
            }
        )
    }

    func testAMessageOnItsWay() {
        let outbox = Outbox(file: file)

        let message = outbox.add("Is the door painted?", pictures: [picture], to: "raynor", now: noon)

        XCTAssertEqual(outbox.messages, [message])
        let shown = message.preview
        XCTAssertEqual(shown.id, message.id)
        XCTAssertTrue(shown.isFromUser)
        XCTAssertEqual(shown.recipient, "raynor")
        XCTAssertEqual(shown.body, "Is the door painted?")
        XCTAssertEqual(shown.deliveryStatus, .sending)
        XCTAssertEqual(shown.date, noon)
        XCTAssertEqual(shown.imageAttachments.map(\.id), [picture.previewId])
    }

    func testADeliveredMessageHasTheServersIds() {
        let outbox = Outbox(file: file)
        let message = outbox.add("Is the door painted?", pictures: [picture], to: "raynor", now: noon)
        let upload = UploadResult(id: "p1", filename: "door.png", mimeType: "image/png", sizeBytes: 3)

        let delivered = message.delivered(
            SendChatMessageResponse(messageId: "m1", timestamp: "2026-12-15 12:00:01"), uploads: [upload]
        )

        XCTAssertEqual(delivered.id, "m1")
        XCTAssertEqual(delivered.createdAt, "2026-12-15 12:00:01")
        XCTAssertEqual(delivered.deliveryStatus, .delivered)
        XCTAssertEqual(delivered.body, "Is the door painted?")
        XCTAssertEqual(delivered.imageAttachments.map(\.id), ["p1"])
        XCTAssertTrue(delivered.isDirect(with: "raynor"))
    }

    /// When the app is closed while a message is on its way, nobody knows whether it arrived.
    func testKeepsItsMessagesAcrossARestart() {
        let outbox = Outbox(file: file)
        let failed = outbox.add("Is the door painted?", pictures: [picture], to: "raynor", now: noon)
        _ = outbox.add("This one is on its way", pictures: [], to: "raynor", now: noon)
        outbox.fail(failed.id)
        XCTAssertEqual(outbox.messages.map(\.preview.deliveryStatus), [.failed, .sending])

        let reopened = Outbox(file: file)

        XCTAssertEqual(reopened.messages.map(\.text), ["Is the door painted?", "This one is on its way"])
        XCTAssertEqual(reopened.messages.first?.pictures, [picture])
        XCTAssertEqual(reopened.messages.map(\.preview.deliveryStatus), [.failed, .failed])
    }

    func testTryingAgain() throws {
        let outbox = Outbox(file: file)
        let message = outbox.add("Hello", pictures: [], to: "raynor", now: noon)
        XCTAssertNil(outbox.retry(message.id), "It is still on its way.")
        outbox.fail(message.id)

        let retried = try XCTUnwrap(outbox.retry(message.id))

        XCTAssertEqual(retried, message)
        XCTAssertEqual(outbox.messages, [message])
        XCTAssertNil(outbox.retry("unknown"))
    }

    func testLeavesNoFileBehind() {
        let outbox = Outbox(file: file)
        let message = outbox.add("Hello", pictures: [], to: "raynor", now: noon)
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))

        outbox.remove(message.id)

        XCTAssertEqual(outbox.messages, [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testKeepsMessagesInANewFolder() {
        let folder = file.deletingPathExtension()
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("unsent.json")

        _ = Outbox(file: file).add("Hello", pictures: [], to: "raynor", now: noon)

        XCTAssertEqual(Outbox(file: file).messages.map(\.text), ["Hello"])
    }

    func testAnUnreadableFileIsAnEmptyOutbox() throws {
        try Data("not json".utf8).write(to: file)

        XCTAssertEqual(Outbox(file: file).messages, [])
    }

    // MARK: - Messages that arrived although the answer got lost

    func testRemovesWhatTurnsOutToHaveArrived() {
        let outbox = Outbox(file: file)
        let failed = outbox.add("Hello", pictures: [], to: "raynor", now: noon)
        outbox.fail(failed.id)
        _ = outbox.add("Anybody there?", pictures: [], to: "raynor", now: noon)

        // The server counts whole seconds, so its time can be a little earlier.
        outbox.removeDelivered([arrived("Hello", at: "2026-12-15 11:59:59")])

        XCTAssertEqual(outbox.messages.map(\.text), ["Anybody there?"])
    }

    func testKeepsWhatOnlyLooksTheSame() {
        let outbox = Outbox(file: file)
        _ = outbox.add("yes", pictures: [], to: "raynor", now: noon)

        outbox.removeDelivered([
            arrived("yes", at: "2026-12-15 11:50:00"),
            arrived("yes", to: "nova", at: "2026-12-15 12:00:00"),
            arrived("yes!", at: "2026-12-15 12:00:00"),
            arrived("yes", at: "2026-12-15 12:00:00", pictures: 1),
        ])

        XCTAssertEqual(outbox.messages.count, 1)
    }

    func testOneArrivedMessageRemovesOnlyOne() {
        let outbox = Outbox(file: file)
        let first = outbox.add("yes", pictures: [], to: "raynor", now: noon)
        let second = outbox.add("yes", pictures: [], to: "raynor", now: noon.addingTimeInterval(1))

        outbox.removeDelivered([arrived("yes", at: "2026-12-15 12:00:01")])

        XCTAssertEqual(outbox.messages, [first])
        XCTAssertNotEqual(first.id, second.id)
    }
}
