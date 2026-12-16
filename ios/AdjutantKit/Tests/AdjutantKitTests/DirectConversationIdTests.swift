import XCTest
@testable import AdjutantKit

/// The server and the app each work out the id of a direct chat. If they disagree, the app hides
/// every message of that chat. So both are tested against `contracts/dm-conversation-id.vectors.json`;
/// the server's side is `backend/tests/unit/dm-conversation-id-contract.test.ts`.
final class DirectConversationIdTests: XCTestCase {
    private struct Contract: Decodable {
        struct Pair: Decodable {
            let memberA: String
            let memberB: String
            let expected: String
        }
        struct WrongId: Decodable {
            let memberA: String
            let memberB: String
            let spaceSeparatedWrongId: String
        }
        let vectors: [Pair]
        let negativeGuard: WrongId
    }

    private let contract: Contract = {
        var url = URL(fileURLWithPath: #filePath)
        // ios/AdjutantKit/Tests/AdjutantKitTests/<this file>
        for _ in 0..<5 { url.deleteLastPathComponent() }
        url.appendPathComponent("contracts/dm-conversation-id.vectors.json")
        // Force unwrapped, because without the examples there is nothing to test.
        return try! JSONDecoder().decode(Contract.self, from: Data(contentsOf: url))
    }()

    func testMatchesTheServersIds() {
        XCTAssertFalse(contract.vectors.isEmpty)
        for pair in contract.vectors {
            XCTAssertEqual(
                Conversation.directId(between: pair.memberA, and: pair.memberB), pair.expected,
                "\(pair.memberA) and \(pair.memberB)"
            )
            XCTAssertEqual(
                Conversation.directId(between: pair.memberB, and: pair.memberA), pair.expected,
                "\(pair.memberB) and \(pair.memberA)"
            )
        }
    }

    func testTheUsersChatWithAnAgent() {
        XCTAssertEqual(Conversation.directId(with: "raynor"), "dm_3bdb35a91aa350baaa2013dc")
        XCTAssertEqual(Conversation.directId(with: "kerrigan"), "dm_b969fd57b68889cacef67083")
    }

    private func message(
        from sender: String, to recipient: String?, conversationId: String? = nil
    ) -> PersistentMessage {
        PersistentMessage(
            id: "m", agentId: sender, recipient: recipient, role: sender == "user" ? .user : .agent,
            body: "Hello", conversationId: conversationId, createdAt: "", updatedAt: ""
        )
    }

    func testWhichMessagesBelongToAChat() {
        let raynor = Conversation.directId(with: "raynor")

        XCTAssertTrue(message(from: "raynor", to: "user", conversationId: raynor).isDirect(with: "raynor"))
        XCTAssertTrue(message(from: "user", to: "raynor", conversationId: raynor).isDirect(with: "raynor"))
        XCTAssertFalse(message(from: "raynor", to: "user", conversationId: raynor).isDirect(with: "nova"))
        // Raynor also writes in channels and to other agents.
        XCTAssertFalse(message(from: "raynor", to: "ops", conversationId: "ops").isDirect(with: "raynor"))
        XCTAssertFalse(
            message(from: "raynor", to: "nova", conversationId: Conversation.directId(between: "raynor", and: "nova"))
                .isDirect(with: "raynor")
        )
    }

    /// Announcements come without the id of a conversation.
    func testMessagesWithoutAConversationId() {
        XCTAssertTrue(message(from: "raynor", to: "user").isDirect(with: "raynor"))
        XCTAssertTrue(message(from: "user", to: "raynor").isDirect(with: "raynor"))
        XCTAssertFalse(message(from: "raynor", to: "user").isDirect(with: "nova"))
        XCTAssertFalse(message(from: "user", to: "nova").isDirect(with: "raynor"))
        XCTAssertFalse(message(from: "raynor", to: "nova").isDirect(with: "raynor"))
        XCTAssertFalse(message(from: "nova", to: "raynor").isDirect(with: "raynor"))
    }

    /// The names are joined with a NUL byte, which looks like a space in an editor. It has been one by mistake.
    func testDoesNotJoinTheNamesWithASpace() {
        let wrong = contract.negativeGuard
        XCTAssertNotEqual(
            Conversation.directId(between: wrong.memberA, and: wrong.memberB), wrong.spaceSeparatedWrongId
        )
    }
}
