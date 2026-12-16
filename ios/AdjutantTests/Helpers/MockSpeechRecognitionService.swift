import Combine
@testable import AdjutantUI

/// Mock implementation of SpeechRecognitionServiceProtocol for testing view models
@MainActor
final class MockSpeechRecognitionService: SpeechRecognitionServiceProtocol {
    typealias ServiceError = SpeechRecognitionError

    var isAvailable: Bool {
        get async { _isAvailable }
    }
    var _isAvailable: Bool = true

    @Published var state: RecognitionState = .idle
    @Published var transcription: String = ""
    @Published var finalTranscription: String?
    @Published var authorizationStatus: SpeechAuthorizationStatus = .notDetermined

    var statePublisher: AnyPublisher<RecognitionState, Never> {
        $state.eraseToAnyPublisher()
    }

    var transcriptionPublisher: AnyPublisher<String, Never> {
        $transcription.eraseToAnyPublisher()
    }

    var finalTranscriptionPublisher: AnyPublisher<String?, Never> {
        $finalTranscription.eraseToAnyPublisher()
    }

    var authorizationStatusPublisher: AnyPublisher<SpeechAuthorizationStatus, Never> {
        $authorizationStatus.eraseToAnyPublisher()
    }

    // Tracking for tests
    var requestAuthorizationCalled = false
    var startRecordingCalled = false
    var stopRecordingCalled = false
    var cancelRecordingCalled = false

    // Configurable behavior
    var authorizationToReturn: SpeechAuthorizationStatus = .authorized
    var shouldThrowOnStartRecording: Bool = false

    func requestAuthorization() async -> SpeechAuthorizationStatus {
        requestAuthorizationCalled = true
        authorizationStatus = authorizationToReturn
        return authorizationToReturn
    }

    func startRecording() throws {
        startRecordingCalled = true
        if shouldThrowOnStartRecording {
            throw SpeechRecognitionError.recognizerUnavailable
        }
        state = .recording
    }

    func stopRecording() {
        stopRecordingCalled = true
        state = .processing
        // Simulate finalization
        let text = transcription
        finalTranscription = text.isEmpty ? nil : text
        state = .idle
    }

    func cancelRecording() {
        cancelRecordingCalled = true
        transcription = ""
        finalTranscription = nil
        state = .idle
    }

    // Helper methods for tests
    func simulateTranscription(_ text: String) {
        transcription = text
    }

    func simulateFinalTranscription(_ text: String) {
        finalTranscription = text
    }

    func simulateError(_ message: String) {
        state = .error(message: message)
    }
}
