import AdjutantKit
import XCTest
@testable import AdjutantUI

/// "Waiting for your answer" on the Sessions tab: what the sessions ask, as the sandbox answered.
@MainActor
final class SessionPromptsViewModelTests: XCTestCase {
    private let server = SessionServerStub()
    private let live = LiveConnectionStub()
    private lazy var viewModel = SessionPromptsViewModel(apiClient: { [server] in server.client }, live: live.connection)

    /// Uncle Bob's two permission prompts and Grace's question.
    private let rmNodeModules = "9a213adc-1694-44cf-9c5a-780433674768"
    private let gracesQuestion = "2a9bd03c-8205-4880-9520-9da07d0b694f"
    private let touchAndList = "98cbe828-466b-46fd-a3a8-64ca6ec53998"

    override func setUp() async throws {
        server.answer("GET /prompts", with: SessionCaptures.prompts)
    }

    func testLoadsWhatWaitsOnceConnectedOldestFirst() async {
        viewModel.connect()
        await live.connect()
        await waitUntil { self.viewModel.count == 3 }

        XCTAssertEqual(viewModel.prompts.map(\.id), [rmNodeModules, gracesQuestion, touchAndList])
        XCTAssertEqual(viewModel.prompts.first?.wants, "wants to run")
        XCTAssertEqual(server.requests, ["GET /prompts"])
    }

    func testLoadsAgainWhenTheConnectionComesBack() async {
        viewModel.connect()
        await live.connect()
        await waitUntil { self.server.requests.count == 1 }

        live.lose()
        live.clients.last?.connectionStateSubject.send(.connected)
        await waitUntil { self.server.requests.count == 2 }
    }

    func testAPromptThatComesLiveIsShownUntilItIsSettled() async throws {
        server.answer("GET /prompts", with: #"{"success":true,"data":[]}"#)
        viewModel.connect()
        await live.connect()
        await waitUntil { self.server.requests.count == 1 }

        try live.receive(json: SessionCaptures.livePromptCame)
        XCTAssertEqual(viewModel.prompts.map(\.agentId), ["grace"])
        XCTAssertEqual(viewModel.prompts.first?.kind, .question)

        try live.receive(json: SessionCaptures.livePromptAnswered)
        XCTAssertTrue(viewModel.prompts.isEmpty)
        XCTAssertNil(viewModel.note)
    }

    func testAnswersWithTheChoiceAndTheAnsweredPromptLeaves() async throws {
        await viewModel.load()
        let prompt = try XCTUnwrap(viewModel.prompts.first { $0.id == touchAndList })
        server.answer("POST /prompts/\(touchAndList)/answer", with: SessionCaptures.answered)

        await viewModel.answer(prompt, .always(index: 1))

        let sent = try XCTUnwrap(server.body(of: "POST /prompts/\(touchAndList)/answer"))
        XCTAssertEqual(sent["choice"] as? String, "always")
        XCTAssertEqual(sent["index"] as? Int, 1)
        XCTAssertEqual(viewModel.prompts.map(\.id), [rmNodeModules, gracesQuestion])
        XCTAssertTrue(viewModel.answering.isEmpty)
        XCTAssertNil(viewModel.note)
    }

    func testAPromptAnsweredElsewhereLeavesWithAShortNote() async throws {
        await viewModel.load()
        let prompt = try XCTUnwrap(viewModel.prompts.first { $0.id == touchAndList })
        server.answer("POST /prompts/\(touchAndList)/answer", status: 409, with: SessionCaptures.answeredAlready)

        await viewModel.answer(prompt, .allow)

        XCTAssertFalse(viewModel.prompts.contains { $0.id == touchAndList })
        XCTAssertEqual(viewModel.note, "uncle-bob got an answer elsewhere already.")
        XCTAssertTrue(viewModel.failures.isEmpty)
    }

    func testAnAnswerThatFailsKeepsThePromptAndSaysWhy() async throws {
        await viewModel.load()
        let prompt = try XCTUnwrap(viewModel.prompts.first { $0.id == rmNodeModules })

        // Nothing answers this one: the stub says 404.
        await viewModel.answer(prompt, .deny(message: nil))

        XCTAssertTrue(viewModel.prompts.contains { $0.id == rmNodeModules })
        XCTAssertNotNil(viewModel.failures[rmNodeModules])
        XCTAssertNil(viewModel.note)
    }

    func testAPushForAWaitingPromptFocusesIt() async {
        await viewModel.focus(on: gracesQuestion)

        XCTAssertEqual(viewModel.focusedPromptId, gracesQuestion)
        XCTAssertNil(viewModel.note)
    }

    func testAPushForASettledPromptSaysHowItWasSettled() async {
        server.answer("GET /prompts", with: #"{"success":true,"data":[]}"#)
        server.answer("GET /prompts/\(touchAndList)", with: SessionCaptures.answered)

        await viewModel.focus(on: touchAndList)

        XCTAssertNil(viewModel.focusedPromptId)
        XCTAssertEqual(
            viewModel.note,
            "uncle-bob's prompt was settled already: Allowed in Adjutant: Accept edits from now on."
        )
    }
}
