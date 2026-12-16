import XCTest
@testable import AdjutantUI

/// Writing a message by speaking it.
@MainActor
final class ChatViewModelSpeechTests: XCTestCase {
    private let server = ChatServerStub()
    private let speech = MockSpeechRecognitionService()
    private lazy var chat = ChatViewModel.sample(server: server, speechService: speech, recipient: "raynor")

    func testStartsRecording() async {
        speech.authorizationStatus = .authorized

        chat.toggleVoiceRecording()

        await waitUntil { self.chat.isRecordingVoice }
        XCTAssertTrue(speech.startRecordingCalled)
    }

    func testAsksForPermissionFirst() async {
        speech.authorizationToReturn = .authorized

        chat.toggleVoiceRecording()

        await waitUntil { self.chat.isRecordingVoice }
        XCTAssertTrue(speech.requestAuthorizationCalled)
    }

    func testSaysThatPermissionIsMissing() async {
        speech.authorizationToReturn = .denied

        chat.toggleVoiceRecording()

        await waitUntil { self.chat.speechError != nil }
        XCTAssertFalse(speech.startRecordingCalled)

        chat.clearSpeechError()
        XCTAssertNil(chat.speechError)
    }

    func testSaysThatRecordingCantStart() {
        speech.authorizationStatus = .authorized
        speech.shouldThrowOnStartRecording = true

        chat.toggleVoiceRecording()

        XCTAssertNotNil(chat.speechError)
    }

    func testSendsWhatWasSaid() async {
        speech.authorizationStatus = .authorized
        chat.toggleVoiceRecording()
        await waitUntil { self.chat.isRecordingVoice }
        speech.simulateTranscription("Print the receipt")
        await waitUntil { self.chat.inputText == "Print the receipt" }

        chat.toggleVoiceRecording()

        await waitUntil { self.server.sent.count == 1 }
        XCTAssertEqual(server.sent[0].body, "Print the receipt")
        XCTAssertEqual(chat.inputText, "")
    }

    func testWhatIsBeingSaidDoesntGoToAnotherAgent() async {
        speech.authorizationStatus = .authorized
        chat.toggleVoiceRecording()
        await waitUntil { self.chat.isRecordingVoice }

        chat.setRecipient("nova")

        XCTAssertTrue(speech.cancelRecordingCalled)
        await waitUntil { !self.chat.isRecordingVoice }
        XCTAssertTrue(server.sent.isEmpty)
    }
}
