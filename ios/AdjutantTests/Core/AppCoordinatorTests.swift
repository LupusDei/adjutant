import XCTest
import AdjutantKit
@testable import AdjutantUI

@MainActor
final class AppCoordinatorTests: XCTestCase {

    private var coordinator: AppCoordinator!

    override func setUp() async throws {
        coordinator = AppCoordinator()
    }

    override func tearDown() async throws {
        coordinator = nil
    }

    func testStartsOnTheOverview() {
        XCTAssertEqual(coordinator.selectedTab, .overview)
        XCTAssertTrue(coordinator.path.isEmpty)
        XCTAssertNil(coordinator.presentedSheet)
        XCTAssertNil(coordinator.presentedAlert)
    }

    // MARK: - Tabs

    func testATabRouteSelectsItsTab() {
        let routes: [(AppRoute, AppTab)] = [
            (.chat, .chat), (.crew, .crew), (.projects, .projects), (.tasks, .tasks),
            (.timeline, .timeline), (.proposals, .proposals), (.settings, .settings), (.overview, .overview),
        ]
        for (route, tab) in routes {
            coordinator.navigate(to: route)
            XCTAssertEqual(coordinator.selectedTab, tab)
            XCTAssertTrue(coordinator.path.isEmpty)
        }
    }

    func testEachTabKeepsItsPath() {
        coordinator.selectTab(.tasks)
        coordinator.navigate(to: .taskDetail(id: "T-1"))

        coordinator.selectTab(.crew)
        XCTAssertTrue(coordinator.path.isEmpty)

        coordinator.selectTab(.tasks)
        XCTAssertEqual(coordinator.path.count, 1)
    }

    /// The server is changed in Settings. What is open elsewhere came from the old one.
    func testClosingPagesLeavesTheGivenTabAlone() {
        coordinator.navigate(to: .openQuestions)
        coordinator.selectTab(.tasks)
        coordinator.navigate(to: .taskDetail(id: "T-1"))
        coordinator.selectTab(.settings)
        coordinator.navigate(to: .themeSettings)

        coordinator.closePages(exceptIn: .settings)

        XCTAssertEqual(coordinator.selectedTab, .settings)
        XCTAssertEqual(coordinator.path.count, 1)
        coordinator.selectTab(.tasks)
        XCTAssertTrue(coordinator.path.isEmpty)
        coordinator.selectTab(.overview)
        XCTAssertTrue(coordinator.path.isEmpty)
    }

    // MARK: - Pushing and popping

    func testDetailsOpenInTheCurrentTab() {
        let raynor = CrewMember(id: "raynor", name: "raynor", type: .agent, status: .idle)
        coordinator.navigate(to: .taskDetail(id: "T-1"))
        coordinator.navigate(to: .agentDetail(member: raynor))

        XCTAssertEqual(coordinator.selectedTab, .overview)
        XCTAssertEqual(coordinator.path.count, 2)
    }

    func testPop() {
        coordinator.navigate(to: .taskDetail(id: "T-1"))
        coordinator.navigate(to: .taskDetail(id: "T-2"))

        coordinator.pop()
        XCTAssertEqual(coordinator.path.count, 1)

        coordinator.popToRoot()
        XCTAssertTrue(coordinator.path.isEmpty)

        coordinator.pop()
        XCTAssertTrue(coordinator.path.isEmpty)
    }

    func testReplacingThePathLeavesOnlyTheNewScreen() {
        coordinator.navigate(to: .taskDetail(id: "T-1"))
        coordinator.navigate(to: .taskDetail(id: "T-2"))

        coordinator.navigateReplacingPath(to: .taskDetail(id: "T-3"))

        XCTAssertEqual(coordinator.path.count, 1)
    }

    // MARK: - Sheets and alerts

    func testSheetComesAndGoes() {
        coordinator.presentSheet(.qrCode(url: "http://example.test"))
        XCTAssertEqual(coordinator.presentedSheet?.id, "qrCode-http://example.test")

        coordinator.dismissSheet()
        XCTAssertNil(coordinator.presentedSheet)
    }

    func testAlertComesAndGoes() {
        coordinator.presentAlert(.error(title: "Not sent", message: "The server is unreachable."))
        XCTAssertNotNil(coordinator.presentedAlert)

        coordinator.dismissAlert()
        XCTAssertNil(coordinator.presentedAlert)
    }

    // MARK: - Links

    private func open(_ link: String) -> Bool {
        coordinator.handleDeepLink(URL(string: link)!)
    }

    func testALinkToATaskOpensIt() {
        XCTAssertTrue(open("adjutant://tasks?id=T-7"))

        XCTAssertEqual(coordinator.selectedTab, .tasks)
        XCTAssertEqual(coordinator.path.count, 1)
    }

    func testALinkToTasksOpensTheList() {
        XCTAssertTrue(open("adjutant://tasks"))

        XCTAssertEqual(coordinator.selectedTab, .tasks)
        XCTAssertTrue(coordinator.path.isEmpty)
    }

    func testALinkToAnAgentOpensTheirChat() {
        XCTAssertTrue(open("adjutant://chat?agent=raynor"))

        XCTAssertEqual(coordinator.selectedTab, .chat)
        XCTAssertEqual(coordinator.pendingChatAgentId, "raynor")
    }

    func testALinkToQuestionsOpensThemOnTheOverview() {
        XCTAssertTrue(open("adjutant://questions"))

        XCTAssertEqual(coordinator.selectedTab, .overview)
        XCTAssertEqual(coordinator.path.count, 1)
    }

    func testOtherLinksAreRefused() {
        XCTAssertFalse(open("other://tasks"))
        XCTAssertFalse(open("adjutant://unknown"))

        XCTAssertEqual(coordinator.selectedTab, .overview)
    }

    // MARK: - Notifications

    func testATappedTaskNotificationOpensTheTask() async {
        coordinator.start()
        coordinator.selectTab(.tasks)
        coordinator.navigate(to: .taskDetail(id: "T-1"))
        coordinator.selectTab(.settings)

        NotificationCenter.default.post(name: .navigateToTask, object: nil, userInfo: ["taskId": "T-2"])
        await waitUntil { self.coordinator.selectedTab == .tasks }

        XCTAssertEqual(coordinator.selectedTab, .tasks)
        XCTAssertEqual(coordinator.path.count, 1, "The task replaces what the tab showed")
    }

    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<100 where !condition() {
            try? await Task.sleep(for: .milliseconds(10))
        }
    }
}

// MARK: - Tabs

final class AppTabTests: XCTestCase {

    func testEveryTabHasItsOwnTitleAndImage() {
        XCTAssertEqual(Set(AppTab.allCases.map(\.title)).count, AppTab.allCases.count)
        XCTAssertEqual(Set(AppTab.allCases.map(\.systemImage)).count, AppTab.allCases.count)
        XCTAssertEqual(Set(AppTab.allCases.map(\.id)).count, AppTab.allCases.count)
    }
}
