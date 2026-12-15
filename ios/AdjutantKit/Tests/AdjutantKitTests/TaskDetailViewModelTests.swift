import XCTest
@testable import AdjutantKit

@MainActor
final class TaskDetailViewModelTests: XCTestCase {

    private let server = FakeTaskServer()

    override func setUp() async throws {
        server.start()
        server.tasks = [
            .fixture("T-1", title: "Parent"),
            .fixture("T-2", title: "Child", parentId: "T-1"),
        ]
    }

    override func tearDown() async throws {
        server.stop()
    }

    private func makeViewModel(_ id: String = "T-1") -> TaskDetailViewModel {
        TaskDetailViewModel(taskId: id, apiClient: server.client)
    }

    private func loaded(_ id: String = "T-1") async -> TaskDetailViewModel {
        let viewModel = makeViewModel(id)
        await viewModel.load()
        return viewModel
    }

    // MARK: - Loading

    func testShowsNothingUntilLoaded() {
        let viewModel = makeViewModel()

        XCTAssertNil(viewModel.detail)
        XCTAssertNil(viewModel.loadError)
    }

    func testLoadShowsTheTaskWithItsSubtasks() async {
        let viewModel = await loaded()

        XCTAssertEqual(viewModel.detail?.task.title, "Parent")
        XCTAssertEqual(viewModel.detail?.subtasks.map(\.id), ["T-2"])
    }

    func testAMissingTaskIsExplained() async {
        let viewModel = await loaded("T-404")

        XCTAssertNil(viewModel.detail)
        XCTAssertEqual(viewModel.loadError, "Task 'T-404' not found")
    }

    func testAFailedReloadKeepsTheTaskOnScreen() async {
        let viewModel = await loaded()

        server.failure = "The database is locked"
        await viewModel.load()

        XCTAssertEqual(viewModel.detail?.task.id, "T-1")
        XCTAssertEqual(viewModel.loadError, "The database is locked")
    }

    /// Someone else deleted it while it was open: a stale copy would only invite failing edits.
    func testATaskDeletedElsewhereDisappears() async {
        let viewModel = await loaded()

        server.tasks = []
        await viewModel.load()

        XCTAssertNil(viewModel.detail)
        XCTAssertEqual(viewModel.loadError, "Task 'T-1' not found")
    }

    func testLoadsWhoCanTakeItAndWhatItCost() async {
        server.agents = [("raynor", "working"), ("ghost", "offline")]
        server.cost = 1.25
        let viewModel = makeViewModel()

        await viewModel.loadExtras()

        XCTAssertEqual(viewModel.agents, ["raynor"])
        XCTAssertEqual(viewModel.cost, 1.25)
    }

    func testKnowsTheNameOfItsProject() async {
        server.projects = [("3ba5667d", "syl"), ("0e578d15", "adjutant")]
        let viewModel = await loaded()
        XCTAssertNil(viewModel.projectName)

        await viewModel.loadExtras()

        XCTAssertEqual(viewModel.projectName, "adjutant")
    }

    func testCostIsAFootnoteNeverAnError() async {
        server.failure = "Offline"
        let viewModel = makeViewModel()

        await viewModel.loadExtras()

        XCTAssertNil(viewModel.cost)
        XCTAssertNil(viewModel.loadError)
        XCTAssertNil(viewModel.changeError)
    }

    // MARK: - Changing

    func testAChangeShowsBeforeTheServerAnswers() async {
        let viewModel = await loaded()

        var shownDuringTheRequest: TaskItem?
        server.onPatch = { shownDuringTheRequest = viewModel.detail?.task }
        await viewModel.change(TaskChanges(priority: .high, assignment: .to("raynor")))

        XCTAssertEqual(shownDuringTheRequest?.priority, .high)
        XCTAssertEqual(shownDuringTheRequest?.assignee, "raynor")
        XCTAssertEqual(viewModel.detail?.task.assignee, "raynor")
    }

    func testASubtaskCanBeChangedFromItsParent() async {
        let viewModel = await loaded()

        await viewModel.change(TaskChanges(status: .done), of: "T-2")

        XCTAssertEqual(viewModel.detail?.subtasks.map(\.status), [.done])
        XCTAssertEqual(viewModel.detail?.task.status, .todo)
    }

    func testARefusedChangeIsUndoneAndExplained() async {
        let viewModel = await loaded()

        server.patchFailure = "Not now"
        await viewModel.change(TaskChanges(status: .done))

        XCTAssertEqual(viewModel.detail?.task.status, .todo)
        XCTAssertEqual(viewModel.changeError, "T-1 was not changed. Not now")
    }

    // MARK: - Editing the text

    func testSavingTextUpdatesTheTask() async throws {
        let viewModel = await loaded()

        try await viewModel.save(title: "  New title ", description: "More")

        XCTAssertEqual(viewModel.detail?.task.title, "New title")
        XCTAssertEqual(viewModel.detail?.task.description, "More")
    }

    func testSavingThrowsSoTheDraftCanBeKept() async {
        let viewModel = await loaded()
        server.patchFailure = "title is too long"

        do {
            try await viewModel.save(title: "x", description: "")
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(viewModel.detail?.task.title, "Parent")
        }
    }

    // MARK: - Subtasks

    func testAddingASubtaskPutsItUnderThisTask() async throws {
        let viewModel = await loaded()

        try await viewModel.addSubtask("Second child")

        XCTAssertEqual(viewModel.detail?.subtasks.map(\.title), ["Child", "Second child"])
        XCTAssertEqual(server.tasks.last?.parentId, "T-1")
        XCTAssertEqual(server.tasks.last?.projectId, viewModel.detail?.task.projectId)
        XCTAssertEqual(viewModel.lastAddedId, server.tasks.last?.id)
    }

    /// The server announces the new subtask as well, and that starts a second load which
    /// overtakes the first.
    func testPointsOutTheNewSubtaskOnlyOnceItIsOnScreen() async throws {
        let viewModel = await loaded()
        var overtaking: Task<Void, Never>?
        server.onGet = {
            if overtaking == nil { overtaking = Task { await viewModel.load() } }
        }
        var wasOnScreen: Bool?
        let pointingOut = viewModel.$lastAddedId.compactMap { $0 }.sink { id in
            wasOnScreen = viewModel.detail?.subtasks.contains { $0.id == id }
        }

        try await viewModel.addSubtask("Second child")
        await overtaking?.value

        XCTAssertEqual(wasOnScreen, true)
        pointingOut.cancel()
    }

    // MARK: - Deleting

    func testDeletingReportsSuccess() async {
        let viewModel = await loaded()

        let deleted = await viewModel.delete()

        XCTAssertTrue(deleted)
        XCTAssertFalse(server.tasks.contains { $0.id == "T-1" })
    }

    func testAFailedDeleteKeepsTheTaskAndSaysWhy() async {
        let viewModel = await loaded()
        server.deleteFailure = "The database is locked"

        let deleted = await viewModel.delete()

        XCTAssertFalse(deleted)
        XCTAssertNotNil(viewModel.detail)
        XCTAssertEqual(viewModel.changeError, "T-1 was not deleted. The database is locked")
    }
}
