import XCTest
@testable import AdjutantKit

final class WebSocketMessageTests: XCTestCase {
    // MARK: - WsClientMessage

    func testChannelSubscriptions() throws {
        for type in ["subscribe", "unsubscribe"] {
            let data = try JSONEncoder().encode(WsClientMessage(type: type, conversationId: "chan-ops"))
            let dict = try JSONSerialization.jsonObject(with: data) as? [String: String]

            XCTAssertEqual(dict, ["type": type, "conversationId": "chan-ops"])
        }
    }

    func testServerMessageBackwardCompatibility() throws {
        let json = """
        {"type":"message","id":"msg-1","from":"agent-1","to":"user","body":"hello","seq":5}
        """
        let msg = try JSONDecoder().decode(WsServerMessage.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(msg.type, "message")
        XCTAssertEqual(msg.id, "msg-1")
        XCTAssertEqual(msg.body, "hello")
        XCTAssertNil(msg.claudeSession)
    }

    // MARK: - Chat messages

    private func chatMessage(_ json: String) throws -> PersistentMessage? {
        PersistentMessage(live: try JSONDecoder().decode(WsServerMessage.self, from: Data(json.utf8)))
    }

    func testAMessageOfTheUsersWithAPicture() throws {
        let message = try XCTUnwrap(chatMessage("""
        {"type":"chat_message","id":"m1","from":"user","to":"raynor","body":"Look","seq":12,
         "timestamp":"2026-12-15 18:00:00","conversationId":"dm_3bdb35a91aa350baaa2013dc",
         "attachments":[{"id":"p1","messageId":"m1","kind":"image","filename":"door.png",
                         "mimeType":"image/png","sizeBytes":3,"createdAt":"2026-12-15 18:00:00"}]}
        """))

        XCTAssertEqual(message.id, "m1")
        XCTAssertTrue(message.isFromUser)
        XCTAssertEqual(message.recipient, "raynor")
        XCTAssertEqual(message.body, "Look")
        XCTAssertEqual(message.date, ServerTime.date(from: "2026-12-15 18:00:00"))
        XCTAssertEqual(message.imageAttachments.map(\.filename), ["door.png"])
        XCTAssertTrue(message.isDirect(with: "raynor"))
    }

    /// The server leaves out which conversation an announcement belongs to.
    func testAnAnnouncement() throws {
        let message = try XCTUnwrap(chatMessage("""
        {"type":"chat_message","id":"m2","from":"nova","to":"user","body":"[COMPLETION] Door: painted",
         "timestamp":"2026-12-15 18:00:00","metadata":{"announcementType":"completion"}}
        """))

        XCTAssertFalse(message.isFromUser)
        XCTAssertTrue(message.isDirect(with: "nova"))
    }

    func testOtherEventsAreNotChatMessages() throws {
        XCTAssertNil(try chatMessage(#"{"type":"typing","from":"raynor","state":"thinking"}"#))
        XCTAssertNil(try chatMessage("""
        {"type":"question:new","questionId":"q1","agentId":"raynor","body":"Red or blue?","urgency":"high"}
        """))
    }
}
