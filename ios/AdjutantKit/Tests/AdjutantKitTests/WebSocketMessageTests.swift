import XCTest
@testable import AdjutantKit

final class WebSocketMessageTests: XCTestCase {
    // MARK: - WsClientMessage Session Fields

    func testClientMessageSessionConnect() throws {
        let msg = WsClientMessage(type: "session_connect", sessionId: "sess-1", replay: true)
        let data = try JSONEncoder().encode(msg)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["type"] as? String, "session_connect")
        XCTAssertEqual(dict["sessionId"] as? String, "sess-1")
        XCTAssertEqual(dict["replay"] as? Bool, true)
        XCTAssertNil(dict["text"])
        XCTAssertNil(dict["approved"])
    }

    func testClientMessageSessionDisconnect() throws {
        let msg = WsClientMessage(type: "session_disconnect", sessionId: "sess-2")
        let data = try JSONEncoder().encode(msg)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["type"] as? String, "session_disconnect")
        XCTAssertEqual(dict["sessionId"] as? String, "sess-2")
    }

    func testClientMessageSessionInput() throws {
        let msg = WsClientMessage(type: "session_input", sessionId: "sess-3", text: "hello world")
        let data = try JSONEncoder().encode(msg)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["type"] as? String, "session_input")
        XCTAssertEqual(dict["sessionId"] as? String, "sess-3")
        XCTAssertEqual(dict["text"] as? String, "hello world")
    }

    func testClientMessageSessionInterrupt() throws {
        let msg = WsClientMessage(type: "session_interrupt", sessionId: "sess-4")
        let data = try JSONEncoder().encode(msg)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["type"] as? String, "session_interrupt")
        XCTAssertEqual(dict["sessionId"] as? String, "sess-4")
    }

    func testClientMessageSessionPermissionResponse() throws {
        let msg = WsClientMessage(
            type: "session_permission_response",
            sessionId: "sess-5",
            approved: true
        )
        let data = try JSONEncoder().encode(msg)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["type"] as? String, "session_permission_response")
        XCTAssertEqual(dict["sessionId"] as? String, "sess-5")
        XCTAssertEqual(dict["approved"] as? Bool, true)
    }

    func testClientMessageSessionPermissionDenied() throws {
        let msg = WsClientMessage(
            type: "session_permission_response",
            sessionId: "sess-6",
            approved: false
        )
        let data = try JSONEncoder().encode(msg)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(dict["approved"] as? Bool, false)
    }

    func testChannelSubscriptions() throws {
        for type in ["subscribe", "unsubscribe"] {
            let data = try JSONEncoder().encode(WsClientMessage(type: type, conversationId: "chan-ops"))
            let dict = try JSONSerialization.jsonObject(with: data) as? [String: String]

            XCTAssertEqual(dict, ["type": type, "conversationId": "chan-ops"])
        }
    }

    func testClientMessageOmitsNilSessionFields() throws {
        let msg = WsClientMessage(type: "auth_response", apiKey: "key")
        let data = try JSONEncoder().encode(msg)
        let dict = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertNil(dict["sessionId"])
        XCTAssertNil(dict["text"])
        XCTAssertNil(dict["approved"])
        XCTAssertNil(dict["replay"])
    }

    // MARK: - WsServerMessage Session Fields

    func testServerMessageSessionConnected() throws {
        let json = """
        {"type":"session_connected","sessionId":"sess-1","buffer":["line1","line2"]}
        """
        let msg = try JSONDecoder().decode(WsServerMessage.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(msg.type, "session_connected")
        XCTAssertEqual(msg.sessionId, "sess-1")
        XCTAssertEqual(msg.buffer, ["line1", "line2"])
    }

    func testServerMessageSessionOutput() throws {
        let json = """
        {"type":"session_output","sessionId":"sess-1","output":"Hello from Claude"}
        """
        let msg = try JSONDecoder().decode(WsServerMessage.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(msg.type, "session_output")
        XCTAssertEqual(msg.sessionId, "sess-1")
        XCTAssertEqual(msg.output, "Hello from Claude")
    }

    func testServerMessageSessionStatus() throws {
        let json = """
        {"type":"session_status","sessionId":"sess-1","status":"working","name":"alpha"}
        """
        let msg = try JSONDecoder().decode(WsServerMessage.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(msg.type, "session_status")
        XCTAssertEqual(msg.sessionId, "sess-1")
        XCTAssertEqual(msg.status, "working")
        XCTAssertEqual(msg.name, "alpha")
    }

    func testServerMessageSessionDisconnected() throws {
        let json = """
        {"type":"session_disconnected","sessionId":"sess-1"}
        """
        let msg = try JSONDecoder().decode(WsServerMessage.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(msg.type, "session_disconnected")
        XCTAssertEqual(msg.sessionId, "sess-1")
    }

    func testServerMessageSessionError() throws {
        let json = """
        {"type":"error","sessionId":"sess-1","code":"session_not_found","message":"No such session"}
        """
        let msg = try JSONDecoder().decode(WsServerMessage.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(msg.type, "error")
        XCTAssertEqual(msg.sessionId, "sess-1")
        XCTAssertEqual(msg.code, "session_not_found")
    }

    func testServerMessageBackwardCompatibility() throws {
        // Existing message types should still decode without session fields
        let json = """
        {"type":"message","id":"msg-1","from":"agent-1","to":"user","body":"hello","seq":5}
        """
        let msg = try JSONDecoder().decode(WsServerMessage.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(msg.type, "message")
        XCTAssertEqual(msg.id, "msg-1")
        XCTAssertEqual(msg.body, "hello")
        XCTAssertNil(msg.output)
        XCTAssertNil(msg.buffer)
        XCTAssertNil(msg.status)
        XCTAssertNil(msg.name)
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
