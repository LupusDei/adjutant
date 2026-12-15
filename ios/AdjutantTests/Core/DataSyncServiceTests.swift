import XCTest
import AdjutantKit
@testable import AdjutantUI

/// The list of agents, which several screens share.
@MainActor
final class DataSyncServiceTests: XCTestCase {

    private var answers: [[CrewMember]] = []
    private var requestCount = 0

    private func agent(_ name: String) -> CrewMember {
        CrewMember(id: name, name: name, type: .agent, status: .idle, unreadMail: 0)
    }

    /// A service whose server gives these answers, one after the other.
    private func service(answering answers: [[CrewMember]]) -> DataSyncService {
        self.answers = answers
        requestCount = 0
        return DataSyncService(loadAgents: { [self] in
            requestCount += 1
            return self.answers.removeFirst()
        })
    }

    func testRefreshLoadsTheAgents() async {
        let sut = service(answering: [[agent("raynor"), agent("nova")]])

        await sut.refreshCrew()

        XCTAssertEqual(sut.crew.map(\.name), ["raynor", "nova"])
    }

    func testAFailedRefreshKeepsTheAgents() async {
        var fails = false
        let sut = DataSyncService(loadAgents: { [self] in
            if fails { throw URLError(.cannotConnectToHost) }
            return [agent("raynor")]
        })
        await sut.refreshCrew()

        fails = true
        await sut.refreshCrew()

        XCTAssertEqual(sut.crew.map(\.name), ["raynor"])
    }

    func testForgettingTheAgentsEmptiesTheList() async {
        let sut = service(answering: [[agent("raynor")], [agent("probe")]])
        await sut.refreshCrew()

        sut.forgetCrew()

        XCTAssertTrue(sut.crew.isEmpty)
        await sut.refreshCrew()
        XCTAssertEqual(sut.crew.map(\.name), ["probe"])
    }

    /// The app changes to another server while the old one is still answering.
    func testAnAnswerFromBeforeTheAgentsWereForgottenDoesNotCount() async {
        var sut: DataSyncService!
        var seen: [[String]] = []
        sut = DataSyncService(loadAgents: { [self] in
            requestCount += 1
            guard requestCount == 1 else { return [agent("probe")] }
            sut.forgetCrew()
            return [agent("raynor")]
        })
        let subscription = sut.$crew.sink { seen.append($0.map(\.name)) }

        await sut.refreshCrew()

        XCTAssertFalse(seen.contains(["raynor"]))
        XCTAssertEqual(sut.crew.map(\.name), ["probe"], "the new server is asked instead")
        subscription.cancel()
    }
}
