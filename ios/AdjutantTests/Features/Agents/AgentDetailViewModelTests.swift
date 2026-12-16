import AdjutantKit
import XCTest
@testable import AdjutantUI

@MainActor
final class AgentDetailViewModelTests: XCTestCase {
    private let server = ChatServerStub()

    private func viewModel(of member: CrewMember, dataSync: DataSyncService? = nil) -> AgentDetailViewModel {
        AgentDetailViewModel(
            member: member,
            apiClient: server.client,
            dataSync: dataSync ?? DataSyncService(loadAgents: { [] })
        )
    }

    func testFollowsTheAgent() async {
        var status = CrewMemberStatus.working
        let dataSync = DataSyncService(loadAgents: { [.sample("nova"), .sample("raynor", status)] })
        let sut = viewModel(of: .sample("raynor"), dataSync: dataSync)

        await dataSync.refreshCrew()
        XCTAssertEqual(sut.member.status, .working)

        status = .blocked
        await dataSync.refreshCrew()
        XCTAssertEqual(sut.member.status, .blocked)
        XCTAssertEqual(sut.member.name, "raynor")
    }

    func testEndsTheSessionOfAnAgent() async {
        let sut = viewModel(of: .sample("raynor", sessionId: "session-1", injectable: true))

        await sut.terminateAgent()

        XCTAssertEqual(server.requests, ["DELETE /sessions/session-1"])
        XCTAssertTrue(sut.didTerminate)
        XCTAssertFalse(sut.isTerminating)
    }

    func testSaysWhyAnAgentIsStillThere() async {
        server.failure = (404, "Session not found: session-1")
        let sut = viewModel(of: .sample("raynor", sessionId: "session-1", injectable: true))

        await sut.terminateAgent()

        XCTAssertFalse(sut.didTerminate)
        XCTAssertFalse(sut.isTerminating)
        XCTAssertEqual(sut.errorMessage, "Session not found: session-1")
    }

    /// Their session is only their connection, and the server has no way to end it.
    func testOnlyAgentsInATerminalCanBeTerminated() {
        XCTAssertTrue(CrewMember.sample("raynor", injectable: true).canBeTerminated)
        XCTAssertFalse(CrewMember.sample("raynor", injectable: false).canBeTerminated)
        XCTAssertFalse(CrewMember.sample("raynor").canBeTerminated)
    }

    func testAnAgentWithoutAPersonaIsNoError() async {
        for member in [CrewMember.sample("raynor"), .sample("nova", personaId: "deleted")] {
            let sut = viewModel(of: member)

            await sut.loadPersona()

            XCTAssertNil(sut.persona)
            XCTAssertNil(sut.errorMessage)
            XCTAssertFalse(sut.isLoadingPersona)
        }
    }

    /// The page must not say that there is no persona then.
    func testSaysWhenThePersonaCouldNotBeLoaded() async {
        server.isDown = true
        let sut = viewModel(of: .sample("raynor"))

        await sut.loadPersona()

        XCTAssertNotNil(sut.errorMessage)
        XCTAssertFalse(sut.isLoadingPersona)
    }
}
