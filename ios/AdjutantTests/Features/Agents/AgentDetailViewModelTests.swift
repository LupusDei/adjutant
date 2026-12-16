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
