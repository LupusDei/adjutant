import XCTest
@testable import AdjutantKit

final class ModelTests: XCTestCase {
    let decoder = JSONDecoder()

    // MARK: - Enum Tests

    func testMessagePriorityDecoding() throws {
        let json = "[0, 1, 2, 3, 4]"
        let priorities = try decoder.decode([MessagePriority].self, from: json.data(using: .utf8)!)

        XCTAssertEqual(priorities, [.urgent, .high, .normal, .low, .lowest])
    }

    func testMessageTypeDecoding() throws {
        let types = ["notification", "task", "scavenge", "reply"]

        for type in types {
            let json = "\"\(type)\""
            let decoded = try decoder.decode(MessageType.self, from: json.data(using: .utf8)!)
            XCTAssertEqual(decoded.rawValue, type)
        }
    }

    func testCrewMemberStatusDecoding() throws {
        let statuses = ["idle", "working", "blocked", "stuck", "offline"]

        for status in statuses {
            let json = "\"\(status)\""
            let decoded = try decoder.decode(CrewMemberStatus.self, from: json.data(using: .utf8)!)
            XCTAssertEqual(decoded.rawValue, status)
        }
    }

    func testAgentTypeDecoding() throws {
        let types = ["user", "agent"]
        for type in types {
            let json = "\"\(type)\""
            let decoded = try decoder.decode(AgentType.self, from: json.data(using: .utf8)!)
            XCTAssertEqual(decoded.rawValue, type)
        }
    }

    // MARK: - Message Tests

    func testMessageDecoding() throws {
        let json = """
        {
            "id": "gb-53tj",
            "from": "system",
            "to": "overseer",
            "subject": "Test subject",
            "body": "Test body",
            "timestamp": "2024-01-15T10:00:00.000Z",
            "read": false,
            "priority": 2,
            "type": "notification",
            "threadId": "thread-123",
            "pinned": false,
            "isInfrastructure": false
        }
        """

        let message = try decoder.decode(Message.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(message.id, "gb-53tj")
        XCTAssertEqual(message.from, "system")
        XCTAssertEqual(message.to, "overseer")
        XCTAssertEqual(message.subject, "Test subject")
        XCTAssertEqual(message.body, "Test body")
        XCTAssertEqual(message.read, false)
        XCTAssertEqual(message.priority, .normal)
        XCTAssertEqual(message.type, .notification)
        XCTAssertEqual(message.threadId, "thread-123")
        XCTAssertEqual(message.pinned, false)
        XCTAssertEqual(message.isInfrastructure, false)
    }

    func testMessageWithOptionalFields() throws {
        let json = """
        {
            "id": "gb-reply",
            "from": "user",
            "to": "user",
            "subject": "RE: Original",
            "body": "Reply body",
            "timestamp": "2024-01-15T11:00:00.000Z",
            "read": true,
            "priority": 1,
            "type": "reply",
            "threadId": "thread-123",
            "replyTo": "gb-original",
            "pinned": true,
            "cc": ["witness/", "refinery/"],
            "isInfrastructure": false
        }
        """

        let message = try decoder.decode(Message.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(message.replyTo, "gb-original")
        XCTAssertEqual(message.cc, ["witness/", "refinery/"])
        XCTAssertEqual(message.pinned, true)
        XCTAssertEqual(message.type, .reply)
    }

    func testMessageSenderName() throws {
        let json = """
        {
            "id": "test",
            "from": "system",
            "to": "user",
            "subject": "",
            "body": "",
            "timestamp": "2024-01-15T10:00:00.000Z",
            "read": false,
            "priority": 2,
            "type": "notification",
            "threadId": "thread",
            "pinned": false,
            "isInfrastructure": false
        }
        """

        let message = try decoder.decode(Message.self, from: json.data(using: .utf8)!)
        XCTAssertEqual(message.senderName, "system")
    }

    // MARK: - CrewMember Tests

    func testCrewMemberDecoding() throws {
        let json = """
        {
            "id": "agent-abc",
            "name": "agent-abc",
            "type": "agent",
            "status": "working",
            "currentTask": "Building feature",
            "unreadMail": 5,
            "firstSubject": "Task assigned",
            "firstFrom": "user",
            "branch": "feature-xyz"
        }
        """

        let member = try decoder.decode(CrewMember.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(member.id, "agent-abc")
        XCTAssertEqual(member.name, "agent-abc")
        XCTAssertEqual(member.type, .agent)
        XCTAssertEqual(member.status, .working)
        XCTAssertEqual(member.currentTask, "Building feature")
        XCTAssertEqual(member.unreadMail, 5)
        XCTAssertEqual(member.branch, "feature-xyz")
    }

    // MARK: - Voice Tests

    func testNotificationResponseDecoding() throws {
        // Synthesized response
        let synthesizedJSON = """
        {
            "audioUrl": "/api/voice/audio/abc123.mp3",
            "duration": 5.5,
            "cached": true,
            "voiceId": "voice-1"
        }
        """

        let synthesized = try decoder.decode(NotificationResponse.self, from: synthesizedJSON.data(using: .utf8)!)
        guard case .synthesized(let response) = synthesized else {
            XCTFail("Expected synthesized response")
            return
        }
        XCTAssertEqual(response.audioUrl, "/api/voice/audio/abc123.mp3")
        XCTAssertEqual(response.duration, 5.5)
        XCTAssertTrue(response.cached)

        // Skipped response
        let skippedJSON = """
        {
            "skipped": true,
            "reason": "Notifications disabled"
        }
        """

        let skipped = try decoder.decode(NotificationResponse.self, from: skippedJSON.data(using: .utf8)!)
        guard case .skipped(let reason) = skipped else {
            XCTFail("Expected skipped response")
            return
        }
        XCTAssertEqual(reason, "Notifications disabled")
    }

    // MARK: - Tunnel Tests

    func testTunnelStatusDecoding() throws {
        let runningJSON = """
        {
            "state": "running",
            "publicUrl": "https://abc123.ngrok.io"
        }
        """

        let running = try decoder.decode(TunnelStatus.self, from: runningJSON.data(using: .utf8)!)
        XCTAssertEqual(running.state, .running)
        XCTAssertEqual(running.publicUrl, "https://abc123.ngrok.io")

        let errorJSON = """
        {
            "state": "error",
            "error": "Failed to connect"
        }
        """

        let error = try decoder.decode(TunnelStatus.self, from: errorJSON.data(using: .utf8)!)
        XCTAssertEqual(error.state, .error)
        XCTAssertEqual(error.error, "Failed to connect")
    }

    // MARK: - ApiResponse Tests

    func testApiResponseSuccessDecoding() throws {
        let json = """
        {
            "success": true,
            "data": {
                "identity": "overseer"
            },
            "timestamp": "2024-01-15T10:00:00.000Z"
        }
        """

        let response = try decoder.decode(ApiResponse<IdentityResponse>.self, from: json.data(using: .utf8)!)

        XCTAssertTrue(response.success)
        XCTAssertNotNil(response.data)
        XCTAssertEqual(response.data?.identity, "overseer")
        XCTAssertNil(response.error)
    }

    func testApiResponseErrorDecoding() throws {
        let json = """
        {
            "success": false,
            "error": {
                "code": "NOT_FOUND",
                "message": "Message not found",
                "details": "Message ID gb-invalid does not exist"
            },
            "timestamp": "2024-01-15T10:00:00.000Z"
        }
        """

        let response = try decoder.decode(ApiResponse<IdentityResponse>.self, from: json.data(using: .utf8)!)

        XCTAssertFalse(response.success)
        XCTAssertNil(response.data)
        XCTAssertNotNil(response.error)
        XCTAssertEqual(response.error?.code, "NOT_FOUND")
        XCTAssertEqual(response.error?.message, "Message not found")
        XCTAssertEqual(response.error?.details, "Message ID gb-invalid does not exist")
    }

    // MARK: - PaginatedResponse Tests

    func testPaginatedResponseDecoding() throws {
        let json = """
        {
            "items": [
                {
                    "id": "gb-1",
                    "from": "system",
                    "to": "user",
                    "subject": "Test",
                    "body": "Body",
                    "timestamp": "2024-01-15T10:00:00.000Z",
                    "read": false,
                    "priority": 2,
                    "type": "notification",
                    "threadId": "thread-1",
                    "pinned": false,
                    "isInfrastructure": false
                }
            ],
            "total": 100,
            "hasMore": true
        }
        """

        let response = try decoder.decode(PaginatedResponse<Message>.self, from: json.data(using: .utf8)!)

        XCTAssertEqual(response.items.count, 1)
        XCTAssertEqual(response.total, 100)
        XCTAssertTrue(response.hasMore)
    }
}
