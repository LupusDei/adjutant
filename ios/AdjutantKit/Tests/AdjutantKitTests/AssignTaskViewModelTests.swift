import XCTest
@testable import AdjutantKit

@MainActor
final class AssignTaskViewModelTests: XCTestCase {

    private let server = FakeTaskServer()

    override func setUp() async throws {
        server.start()
        server.tasks = [
            .fixture("T-1"),
            .fixture("T-2", assignee: "nova"),
            .fixture("T-3", status: .done),
        ]
    }

    override func tearDown() async throws {
        server.stop()
    }

    private func loaded() async -> AssignTaskViewModel {
        let viewModel = AssignTaskViewModel(agent: "raynor", apiClient: server.client)
        await viewModel.load()
        return viewModel
    }

    func testStartsOutLoading() {
        let viewModel = AssignTaskViewModel(agent: "raynor", apiClient: server.client)

        XCTAssertTrue(viewModel.isLoading)
        XCTAssertTrue(viewModel.tasks.isEmpty)
    }

    func testOffersOpenTasksThatNobodyHas() async {
        let viewModel = await loaded()

        XCTAssertEqual(viewModel.tasks.map(\.id), ["T-1"])
        XCTAssertFalse(viewModel.isLoading)
        XCTAssertNil(viewModel.error)
    }

    /// The tasks come from every project, so each one says where it belongs.
    func testNamesTheProjectOfEachTask() async {
        server.projects = [("3ba5667d", "syl"), ("0e578d15", "adjutant")]
        let viewModel = await loaded()

        XCTAssertEqual(viewModel.projectName(of: viewModel.tasks[0]), "adjutant")
    }

    func testATaskOfAnUnknownProjectIsStillOffered() async {
        let viewModel = await loaded()

        XCTAssertEqual(viewModel.tasks.map(\.id), ["T-1"])
        XCTAssertNil(viewModel.projectName(of: viewModel.tasks[0]))
    }

    func testSaysWhyTheTasksDidNotLoad() async {
        server.failure = "The database is locked"
        let viewModel = await loaded()

        XCTAssertEqual(viewModel.error, "Tasks could not be loaded. The database is locked")
        XCTAssertFalse(viewModel.isLoading)
    }

    func testAssigningGivesTheTaskToTheAgent() async {
        let viewModel = await loaded()

        let isAssigned = await viewModel.assign("T-1")

        XCTAssertTrue(isAssigned)
        XCTAssertEqual(server.tasks[0].assignee, "raynor")
    }

    func testSaysWhyATaskWasNotAssigned() async {
        let viewModel = await loaded()
        server.patchFailure = "The database is locked"

        let isAssigned = await viewModel.assign("T-1")

        XCTAssertFalse(isAssigned)
        XCTAssertEqual(viewModel.error, "T-1 was not assigned. The database is locked")
        XCTAssertNil(server.tasks[0].assignee)
    }
}
