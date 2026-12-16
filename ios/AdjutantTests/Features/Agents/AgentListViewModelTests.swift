import AdjutantKit
import XCTest
@testable import AdjutantUI

@MainActor
final class AgentListViewModelTests: XCTestCase {
    private let server = ChatServerStub()
    private lazy var dataSync = DataSyncService(loadAgents: { [server] in try await server.client.getAgents() })
    private lazy var sut = AgentListViewModel(apiClient: server.client, dataSync: dataSync)

    private var names: [String] { sut.groupedCrewMembers.flatMap(\.members).map(\.name) }

    func testShowsNothingBeforeTheServerHasAnswered() {
        XCTAssertFalse(sut.hasLoaded)
        XCTAssertTrue(sut.groupedCrewMembers.isEmpty)
        XCTAssertEqual(sut.displayedCount, 0)
        XCTAssertFalse(sut.hasActiveFilters)
    }

    func testSortsTheAgentsByName() async {
        server.agents = [.sample("zeratul"), .sample("Nova"), .sample("raynor")]

        await sut.refresh()

        XCTAssertEqual(names, ["Nova", "raynor", "zeratul"])
        XCTAssertTrue(sut.hasLoaded)
        XCTAssertNil(sut.errorMessage)
    }

    /// The screen must not say that there are no agents then.
    func testSaysWhenTheServerCannotBeReached() async {
        server.isDown = true
        await sut.refresh()
        XCTAssertNotNil(sut.errorMessage)
        XCTAssertFalse(sut.hasLoaded)
        XCTAssertFalse(sut.isLoading)

        server.isDown = false
        await sut.refresh()
        XCTAssertNil(sut.errorMessage)
        XCTAssertTrue(sut.hasLoaded)
    }

    func testKeepsTheAgentsWhenARefreshFails() async {
        server.agents = [.sample("raynor")]
        await sut.refresh()

        server.isDown = true
        await sut.refresh()

        XCTAssertEqual(names, ["raynor"])
        XCTAssertNotNil(sut.errorMessage)
    }

    func testFindsAgentsByNameAndByWhatTheyDo() async {
        server.agents = [.sample("raynor", doing: "Build the receipt"), .sample("nova", doing: "Fix the price")]
        await sut.refresh()

        sut.searchText = "RAY"
        XCTAssertEqual(names, ["raynor"])

        sut.searchText = "price"
        XCTAssertEqual(names, ["nova"])

        sut.searchText = "nobody"
        XCTAssertEqual(names, [])
        XCTAssertTrue(sut.hasActiveFilters)

        sut.clearFilters()
        XCTAssertEqual(names, ["nova", "raynor"])
        XCTAssertFalse(sut.hasActiveFilters)
    }

    func testFiltersByStatusButCountsThemAll() async {
        server.agents = [.sample("raynor", .working), .sample("nova", .blocked), .sample("kerrigan", .working)]
        await sut.refresh()

        sut.selectedStatus = .blocked

        XCTAssertEqual(names, ["nova"])
        XCTAssertEqual(sut.statusCounts, [.working: 2, .blocked: 1])
    }

    func testEndsTheSessionOfAnAgent() async {
        let agent = CrewMember.sample("raynor", sessionId: "session-1", injectable: true)
        server.agents = [agent]
        await sut.refresh()
        server.agents = []

        let isGone = await sut.terminateAgent(agent)

        XCTAssertTrue(isGone)
        XCTAssertTrue(server.requests.contains("DELETE /sessions/session-1"))
        XCTAssertEqual(names, [])
    }

    func testSaysWhyAnAgentIsStillThere() async {
        server.failure = (404, "Session not found: session-1")

        let isGone = await sut.terminateAgent(.sample("raynor", sessionId: "session-1", injectable: true))

        XCTAssertFalse(isGone)
        XCTAssertEqual(sut.errorMessage, "Session not found: session-1")
    }
}
