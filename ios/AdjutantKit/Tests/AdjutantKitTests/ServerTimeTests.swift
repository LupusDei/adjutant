import XCTest
@testable import AdjutantKit

final class ServerTimeTests: XCTestCase {
    /// 15 December 2026, 18:00:00 UTC
    private let date = Date(timeIntervalSince1970: 1_797_357_600)

    func testReadsEveryWayTheServerWritesATime() {
        XCTAssertEqual(ServerTime.date(from: "2026-12-15T18:00:00.000Z"), date)
        XCTAssertEqual(ServerTime.date(from: "2026-12-15T18:00:00Z"), date)
        XCTAssertEqual(ServerTime.date(from: "2026-12-15 18:00:00"), date, "straight from the database, in UTC")
    }

    func testAnythingElseIsNoTime() {
        XCTAssertNil(ServerTime.date(from: ""))
        XCTAssertNil(ServerTime.date(from: "yesterday"))
        XCTAssertNil(ServerTime.date(from: "2026-12-15"))
    }

    func testSaysHowLongAgoItWas() {
        let now = date.addingTimeInterval(5 * 60)

        XCTAssertEqual(ServerTime.age(of: "2026-12-15 18:00:00", now: now), ServerTime.age(of: "2026-12-15T18:00:00Z", now: now))
        XCTAssertTrue(ServerTime.age(of: "2026-12-15 18:00:00", now: now).contains("5"))
        XCTAssertEqual(ServerTime.age(of: "soon", now: now), "soon")
    }

    func testInTheFirstMinuteItWasJustNow() {
        let created = "2026-12-15 18:00:00"

        XCTAssertEqual(ServerTime.age(of: created, now: date), "just now")
        XCTAssertEqual(ServerTime.age(of: created, now: date.addingTimeInterval(59)), "just now")
        XCTAssertNotEqual(ServerTime.age(of: created, now: date.addingTimeInterval(61)), "just now")
        XCTAssertEqual(
            ServerTime.age(of: created, now: date.addingTimeInterval(-3)), "just now",
            "the phone's clock may be a little behind"
        )
    }

    /// What has a time in the app, with the time as its request really sends it.
    func testEverythingWithATimeHasADate() throws {
        let database = "2026-12-15 18:00:00"
        XCTAssertEqual(PersistentMessage(id: "m", agentId: "nova", role: .agent, body: "", createdAt: database, updatedAt: database).date, date)
        XCTAssertEqual(Proposal(id: "p", author: "nova", title: "", description: "", type: .engineering, status: .pending, createdAt: database, updatedAt: database).createdDate, date)
        XCTAssertEqual(ProposalComment(id: "c", proposalId: "p", author: "nova", body: "", createdAt: database).createdDate, date)
        XCTAssertEqual(ProposalRevision(id: "r", proposalId: "p", revisionNumber: 1, author: "nova", title: "", description: "", type: "engineering", changelog: "", createdAt: database).createdDate, date)
        XCTAssertEqual(try question(createdAt: database).createdDate, date)
        XCTAssertEqual(TimelineEvent(id: "e", eventType: "message_sent", agentId: "nova", action: "", createdAt: "2026-12-15T18:00:00Z").date, date)
    }

    func testAQuestionSaysHowLongItHasBeenWaiting() throws {
        let question = try question(createdAt: "2026-12-15 18:00:00")

        XCTAssertEqual(question.waitingTime(now: date.addingTimeInterval(20)), "<1M")
        XCTAssertEqual(question.waitingTime(now: date.addingTimeInterval(5 * 60)), "5M")
        XCTAssertEqual(question.waitingTime(now: date.addingTimeInterval(3 * 3600)), "3H")
        XCTAssertEqual(question.waitingTime(now: date.addingTimeInterval(50 * 3600)), "2D")
    }

    private func question(createdAt: String) throws -> AgentQuestion {
        let json: [String: Any] = [
            "id": "q1", "projectId": "0e578d15", "agentId": "nova", "body": "Which price?", "category": "decision",
            "urgency": "high", "status": "open", "createdAt": createdAt, "updatedAt": createdAt,
        ]
        return try JSONDecoder().decode(AgentQuestion.self, from: JSONSerialization.data(withJSONObject: json))
    }
}
