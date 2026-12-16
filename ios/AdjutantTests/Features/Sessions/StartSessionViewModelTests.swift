import AdjutantKit
import XCTest
@testable import AdjutantUI

/// The Start session sheet, against what the sandbox answered.
@MainActor
final class StartSessionViewModelTests: XCTestCase {
    private let server = SessionServerStub()
    private lazy var viewModel = StartSessionViewModel(apiClient: { [server] in server.client })

    private let cornerShop = "2da33e23"
    private let grace = "46199fd5-91ec-4229-a960-76d308293150"
    private let uncleBob = "5a1283ed-0a82-4934-9fbb-cc3fa3b53c5d"

    override func setUp() async throws {
        server.answer("GET /projects", with: SessionCaptures.projects)
        server.answer("GET /sessions/start-options", with: SessionCaptures.startOptionsUncleBobFree)
    }

    func testStartsInTheFirstProjectWithoutAPersonaAndAsking() async {
        await viewModel.load()

        XCTAssertEqual(viewModel.projectId, cornerShop)
        XCTAssertNil(viewModel.personaId)
        XCTAssertEqual(viewModel.mode, .ask)
        XCTAssertNil(viewModel.blocker)
        XCTAssertNil(viewModel.lastConversation)
        XCTAssertTrue(viewModel.canStart)
    }

    func testAPersonaInAnotherSessionCantBeStarted() async {
        await viewModel.load()

        viewModel.personaId = grace

        XCTAssertTrue(viewModel.persona?.isInUse ?? false)
        XCTAssertFalse(viewModel.canStart)
    }

    func testAPersonaThatWentIntoASessionMeanwhileIsLetGo() async {
        await viewModel.load()
        viewModel.personaId = uncleBob

        server.answer("GET /sessions/start-options", with: SessionCaptures.startOptions)
        await viewModel.load()

        XCTAssertNil(viewModel.personaId)
    }

    func testStartsAsAPersonaAndContinuesItsLastConversation() async throws {
        await viewModel.load()
        viewModel.personaId = uncleBob
        viewModel.mode = .auto
        server.answer("POST /sessions/start", status: 201, with: SessionCaptures.startedResumed)

        XCTAssertEqual(viewModel.lastConversation?.sessionId, "796c762c-ed9c-4998-8686-a84f793fba84")
        let session = await viewModel.start()

        let sent = try XCTUnwrap(server.body(of: "POST /sessions/start"))
        XCTAssertEqual(sent["projectId"] as? String, cornerShop)
        XCTAssertEqual(sent["personaId"] as? String, uncleBob)
        XCTAssertEqual(sent["permissionMode"] as? String, "auto")
        XCTAssertEqual(sent["resume"] as? Bool, true)
        XCTAssertEqual(session?.persona?.name, "Uncle Bob")
        XCTAssertEqual(session?.permissionMode, .auto)
        XCTAssertTrue(session?.startedByAdjutant ?? false)
        XCTAssertNil(viewModel.error)
        XCTAssertFalse(viewModel.isStarting)
    }

    func testStartsAFreshConversationWhenToldTo() async throws {
        await viewModel.load()
        viewModel.personaId = uncleBob
        viewModel.resume = false
        server.answer("POST /sessions/start", status: 201, with: SessionCaptures.startedResumed)

        _ = await viewModel.start()

        XCTAssertEqual(try XCTUnwrap(server.body(of: "POST /sessions/start"))["resume"] as? Bool, false)
    }

    func testWithoutAPersonaTheRequestSaysSo() async throws {
        await viewModel.load()
        viewModel.mode = .bypass
        server.answer("POST /sessions/start", status: 201, with: SessionCaptures.started)

        let session = await viewModel.start()

        let sent = try XCTUnwrap(server.body(of: "POST /sessions/start"))
        XCTAssertTrue(sent["personaId"] is NSNull)
        XCTAssertEqual(sent["resume"] as? Bool, false)
        XCTAssertEqual(session?.permissionMode, .bypass)
    }

    func testChoosingAnotherPersonaOffersToContinueAgain() async {
        await viewModel.load()
        viewModel.personaId = uncleBob
        viewModel.resume = false

        viewModel.personaId = nil
        viewModel.personaId = uncleBob

        XCTAssertTrue(viewModel.resume)
    }

    func testSaysInPlainWordsWhyASessionDidntStart() async {
        await viewModel.load()
        viewModel.personaId = uncleBob
        server.answer("POST /sessions/start", status: 409, with: SessionCaptures.startBusy)

        let session = await viewModel.start()

        XCTAssertNil(session)
        XCTAssertEqual(
            viewModel.error,
            "Uncle Bob is in another session already (corner-shop). Stop it, or take the persona from it, first."
        )
        XCTAssertFalse(viewModel.isStarting)
    }
}
