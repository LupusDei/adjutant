import XCTest
@testable import AdjutantKit

/// The Tasks tab's logic, against a pretend server that remembers what it was asked.
@MainActor
final class TasksViewModelTests: XCTestCase {

    private let server = FakeTaskServer()
    private var defaults: UserDefaults!

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: "TasksViewModelTests")
        defaults.removePersistentDomain(forName: "TasksViewModelTests")
        server.start()
    }

    override func tearDown() async throws {
        server.stop()
    }

    private func makeViewModel() -> TasksViewModel {
        TasksViewModel(apiClient: { [server] in server.client }, defaults: defaults)
    }

    // MARK: - Loading

    func testStartsOutLoadingWithNothingToShow() {
        let viewModel = makeViewModel()

        XCTAssertTrue(viewModel.isLoading)
        XCTAssertTrue(viewModel.isEmpty)
        XCTAssertNil(viewModel.loadError)
    }

    func testLoadSplitsTasksByStatusInServerOrder() async {
        server.tasks = [
            .fixture("T-3", status: .inProgress), .fixture("T-9", status: .todo),
            .fixture("T-1", status: .todo), .fixture("T-5", status: .done),
        ]
        let viewModel = makeViewModel()

        await viewModel.load()

        XCTAssertEqual(viewModel.tasks(.inProgress).map(\.id), ["T-3"])
        XCTAssertEqual(viewModel.tasks(.todo).map(\.id), ["T-9", "T-1"])
        XCTAssertEqual(viewModel.tasks(.done).map(\.id), ["T-5"])
        XCTAssertFalse(viewModel.isLoading)
    }

    func testUnfilteredShowsTopLevelTasksOnly() async {
        await makeViewModel().load()

        XCTAssertEqual(server.listQueries.map { $0["parentId"] }, ["none", "none"])
    }

    /// An agent's own work is usually a subtask, so a filter has to look inside.
    func testAFilterReachesIntoSubtasks() async {
        let viewModel = makeViewModel()
        viewModel.filter.assignee = "raynor"

        await viewModel.load()

        XCTAssertEqual(server.listQueries.map { $0["parentId"] }, [nil, nil])
        XCTAssertEqual(server.listQueries.map { $0["assignee"] }, ["raynor", "raynor"])
    }

    func testSearchIgnoresSpacesAround() async {
        let viewModel = makeViewModel()
        viewModel.filter.search = "  badge "

        await viewModel.load()

        XCTAssertEqual(server.listQueries.map { $0["q"] }, ["badge", "badge"])
    }

    func testSpacesAloneAreNotAFilter() async {
        let viewModel = makeViewModel()
        viewModel.filter.search = "   "

        await viewModel.load()

        XCTAssertFalse(viewModel.filter.isActive)
        XCTAssertEqual(server.listQueries.map { $0["q"] }, [nil, nil])
    }

    func testAFailedLoadKeepsWhatWasShowing() async {
        server.tasks = [.fixture("T-1")]
        let viewModel = makeViewModel()
        await viewModel.load()

        server.failure = "The database is locked"
        await viewModel.load()

        XCTAssertEqual(viewModel.tasks(.todo).map(\.id), ["T-1"])
        XCTAssertEqual(viewModel.loadError, "Tasks could not be loaded. The database is locked")

        server.failure = nil
        await viewModel.load()
        XCTAssertNil(viewModel.loadError)
    }

    func testAnotherProjectsTasksDisappearWhileItsTasksLoad() async {
        server.tasks = [.fixture("T-1")]
        let viewModel = makeViewModel()
        await viewModel.load()

        server.failure = "Offline"
        viewModel.filter.projectId = "3ba5667d"
        await viewModel.load()

        XCTAssertTrue(viewModel.isEmpty)
    }

    // MARK: - Finished tasks

    func testFinishedTasksComeAPageAtATime() async {
        let page = TasksViewModel.donePageSize
        server.tasks = (0..<(page + 5)).map { .fixture("T-\($0)", status: .done) }
        let viewModel = makeViewModel()

        await viewModel.load()
        XCTAssertEqual(viewModel.tasks(.done).count, page)
        XCTAssertTrue(viewModel.hasMoreDone)

        await viewModel.showMoreDone()
        XCTAssertEqual(viewModel.tasks(.done).count, page + 5)
        XCTAssertFalse(viewModel.hasMoreDone)
    }

    // MARK: - Choices

    func testOffersProjectsAndTheAgentsThatAreAround() async {
        server.projects = [("0e578d15", "adjutant"), ("3ba5667d", "syl")]
        server.agents = [("raynor", "working"), ("ghost", "offline"), ("nova", "idle")]
        let viewModel = makeViewModel()

        await viewModel.loadChoices()

        XCTAssertEqual(viewModel.projects.map(\.name), ["adjutant", "syl"])
        XCTAssertEqual(viewModel.agents, ["nova", "raynor"])
    }

    func testRemembersTheChosenProject() async {
        makeViewModel().filter.projectId = "3ba5667d"

        XCTAssertEqual(makeViewModel().filter.projectId, "3ba5667d")
    }

    func testFallsBackToAllProjectsWhenTheChosenOneIsGone() async {
        server.projects = [("0e578d15", "adjutant")]
        let viewModel = makeViewModel()
        viewModel.filter.projectId = "deleted1"

        await viewModel.loadChoices()

        XCTAssertNil(viewModel.filter.projectId)
    }

    /// No answer is not the same as "no projects": keep the choice when the request fails.
    func testKeepsTheChosenProjectWhenProjectsCannotBeLoaded() async {
        server.failure = "Offline"
        let viewModel = makeViewModel()
        viewModel.filter.projectId = "3ba5667d"

        await viewModel.loadChoices()

        XCTAssertEqual(viewModel.filter.projectId, "3ba5667d")
    }

    // MARK: - One person's tasks

    func testOnePersonsTasksComeFromEveryProject() async {
        makeViewModel().filter.projectId = "3ba5667d"
        let viewModel = TasksViewModel(assignee: "raynor", apiClient: { [server] in server.client })

        await viewModel.load()

        XCTAssertEqual(server.listQueries.map { $0["assignee"] }, ["raynor", "raynor"])
        XCTAssertEqual(server.listQueries.map { $0["projectId"] }, [nil, nil])
        XCTAssertEqual(makeViewModel().filter.projectId, "3ba5667d", "The Tasks tab keeps its project")
    }

    // MARK: - Adding

    func testAddingTheDraftCreatesTheTaskAndShowsIt() async {
        let viewModel = makeViewModel()
        viewModel.filter.projectId = "3ba5667d"
        viewModel.draft.title = "  Write the notes "
        viewModel.draft.priority = .high
        viewModel.draft.assignee = "raynor"

        await viewModel.addDraft()

        XCTAssertEqual(viewModel.tasks(.todo).map(\.title), ["Write the notes"])
        XCTAssertEqual(server.tasks.map(\.projectId), ["3ba5667d"])
        XCTAssertEqual(server.tasks.map(\.priority), [.high])
        XCTAssertEqual(server.tasks.map(\.assignee), ["raynor"])
    }

    /// Several tasks in a row usually go to the same project, but not to the same person.
    func testAfterAddingOnlyTheChosenProjectStays() async {
        let viewModel = makeViewModel()
        viewModel.draft = .init(title: "Write the notes", priority: .high, assignee: "raynor", projectId: "0e578d15")

        await viewModel.addDraft()

        XCTAssertEqual(viewModel.draft, .init(projectId: "0e578d15"))
        XCTAssertNil(viewModel.draftError)
    }

    /// A new task often lands outside the part of the list that is showing.
    func testPointsOutTheTaskThatWasJustAdded() async {
        server.tasks = [.fixture("T-1")]
        let viewModel = makeViewModel()
        viewModel.draft = .init(title: "Write the notes", projectId: "0e578d15")
        XCTAssertNil(viewModel.lastAddedId)

        await viewModel.addDraft()

        XCTAssertEqual(viewModel.lastAddedId, server.tasks.last?.id)
        XCTAssertEqual(viewModel.tasks(.todo).last?.id, viewModel.lastAddedId)
    }

    /// The server announces the new task as well, and that starts a second load which overtakes
    /// the first. Pointing out a row that is not there yet would scroll nowhere.
    func testPointsOutTheNewTaskOnlyOnceItIsInTheList() async {
        let viewModel = makeViewModel()
        viewModel.draft = .init(title: "Write the notes", projectId: "0e578d15")
        var overtaking: Task<Void, Never>?
        server.onGet = {
            if overtaking == nil { overtaking = Task { await viewModel.load() } }
        }
        var wasInTheList: Bool?
        let pointingOut = viewModel.$lastAddedId.compactMap { $0 }.sink { id in
            wasInTheList = viewModel.tasks(.todo).contains { $0.id == id }
        }

        await viewModel.addDraft()
        await overtaking?.value

        XCTAssertEqual(wasInTheList, true)
        pointingOut.cancel()
    }

    /// Otherwise the list would jump there later, when the filter changes.
    func testDoesNotPointOutANewTaskThatTheFilterHides() async {
        let viewModel = makeViewModel()
        viewModel.filter.projectId = "0e578d15"
        viewModel.draft = .init(title: "Write the notes")
        server.onGet = { [server] in server.tasks = [] }

        await viewModel.addDraft()
        server.onGet = {}
        server.tasks = [.fixture("T-100")]
        await viewModel.load()

        XCTAssertEqual(viewModel.tasks(.todo).map(\.id), ["T-100"])
        XCTAssertNil(viewModel.lastAddedId)
    }

    func testAFailedAddKeepsTheDraftAndSaysWhy() async {
        let viewModel = makeViewModel()
        viewModel.draft = .init(title: "Write the notes", projectId: "0e578d15")

        server.failure = "The database is locked"
        await viewModel.addDraft()

        XCTAssertEqual(viewModel.draft.title, "Write the notes")
        XCTAssertEqual(viewModel.draftError, "The task was not added. The database is locked")
        XCTAssertNil(viewModel.lastAddedId)
    }

    func testAsksForAProjectWhenEveryProjectIsShowing() async {
        let viewModel = makeViewModel()
        viewModel.draft.title = "Write the notes"

        await viewModel.addDraft()
        XCTAssertEqual(viewModel.draftError, "Choose a project for this task.")
        XCTAssertTrue(server.tasks.isEmpty)

        viewModel.draft.projectId = "0e578d15"
        XCTAssertNil(viewModel.draftError, "Editing the draft answers the question")
    }

    func testAnEmptyDraftIsNotAdded() async {
        let viewModel = makeViewModel()
        viewModel.filter.projectId = "0e578d15"
        viewModel.draft.title = "   "

        await viewModel.addDraft()

        XCTAssertTrue(server.tasks.isEmpty)
        XCTAssertFalse(viewModel.draft.isReady)
    }

    /// Two quick taps on "Add" must not make two tasks.
    func testAddingTwiceAtOnceCreatesOneTask() async {
        let viewModel = makeViewModel()
        viewModel.draft = .init(title: "Write the notes", projectId: "0e578d15")

        async let first: Void = viewModel.addDraft()
        async let second: Void = viewModel.addDraft()
        _ = await (first, second)

        XCTAssertEqual(server.tasks.count, 1)
    }

    func testTextTypedWhileAddingIsKept() async {
        let viewModel = makeViewModel()
        viewModel.draft = .init(title: "Write the notes", projectId: "0e578d15")
        server.onPost = { viewModel.draft.title = "Write the notes, and more" }

        await viewModel.addDraft()

        XCTAssertEqual(viewModel.draft.title, "Write the notes, and more")
    }

    // MARK: - Changing

    func testAChangeShowsBeforeTheServerAnswers() async {
        server.tasks = [.fixture("T-1")]
        let viewModel = makeViewModel()
        await viewModel.load()

        var shownDuringTheRequest: [String] = []
        server.onPatch = { shownDuringTheRequest = viewModel.tasks(.done).map(\.id) }
        await viewModel.change("T-1", TaskChanges(status: .done))

        XCTAssertEqual(shownDuringTheRequest, ["T-1"])
        XCTAssertEqual(viewModel.tasks(.done).map(\.id), ["T-1"])
        XCTAssertNil(viewModel.changeError)
    }

    func testARefusedChangeIsUndoneAndExplained() async {
        server.tasks = [.fixture("T-1")]
        let viewModel = makeViewModel()
        await viewModel.load()

        server.patchFailure = "Task 'T-1' not found"
        await viewModel.change("T-1", TaskChanges(status: .done))

        XCTAssertEqual(viewModel.tasks(.todo).map(\.id), ["T-1"])
        XCTAssertEqual(viewModel.changeError, "T-1 was not changed. Task 'T-1' not found")
    }

    func testTheNextChangeClearsAnOldError() async {
        server.tasks = [.fixture("T-1")]
        let viewModel = makeViewModel()
        await viewModel.load()
        server.patchFailure = "Nope"
        await viewModel.change("T-1", TaskChanges(status: .done))

        server.patchFailure = nil
        await viewModel.change("T-1", TaskChanges(priority: .high))

        XCTAssertNil(viewModel.changeError)
    }

    func testDeletingRemovesTheRow() async {
        server.tasks = [.fixture("T-1"), .fixture("T-2")]
        let viewModel = makeViewModel()
        await viewModel.load()

        await viewModel.delete("T-1")

        XCTAssertEqual(viewModel.tasks(.todo).map(\.id), ["T-2"])
    }

    func testAFailedDeleteIsExplained() async {
        server.tasks = [.fixture("T-1")]
        let viewModel = makeViewModel()
        await viewModel.load()

        server.deleteFailure = "The database is locked"
        await viewModel.delete("T-1")

        XCTAssertEqual(viewModel.tasks(.todo).map(\.id), ["T-1"])
        XCTAssertEqual(viewModel.changeError, "T-1 was not deleted. The database is locked")
    }
}
