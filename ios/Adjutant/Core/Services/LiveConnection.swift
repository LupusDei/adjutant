import AdjutantKit
import Combine
import UIKit

/// What the server sends by itself while a screen is open. The connection closes while the app is
/// in the background, and opens again by itself when the app or the network is back.
///
/// What happens in between is lost, so load everything again whenever it is connected.
@MainActor
final class LiveConnection: ObservableObject {
    @Published private(set) var state: WebSocketConnectionState = .disconnected

    let incomingMessage = PassthroughSubject<PersistentMessage, Never>()
    /// The id of an agent that has started or finished something.
    let agentStatusChange = PassthroughSubject<String, Never>()
    /// An agent has asked something, or a question has been answered or dismissed.
    let questionChange = PassthroughSubject<Void, Never>()
    /// A Claude session that started, changed its status or ended.
    let sessionChange = PassthroughSubject<ClaudeSession, Never>()
    /// A permission prompt or question of a session that came, was answered or was settled.
    let promptChange = PassthroughSubject<SessionPrompt, Never>()

    private let makeClient: @MainActor (APIClientConfiguration) -> WebSocketClient
    /// Nil while no screen needs it.
    private var server: APIClientConfiguration?
    private var client: WebSocketClient?
    private var clientEvents = Set<AnyCancellable>()
    private var appEvents = Set<AnyCancellable>()
    private var isInBackground = false

    init(
        makeClient: @escaping @MainActor (APIClientConfiguration) -> WebSocketClient = {
            WebSocketClient(baseURL: $0.baseURL, apiKey: $0.apiKey)
        }
    ) {
        self.makeClient = makeClient

        let app = NotificationCenter.default
        app.publisher(for: UIApplication.didEnterBackgroundNotification)
            .sink { [weak self] _ in self?.pause() }
            .store(in: &appEvents)
        app.publisher(for: UIApplication.willEnterForegroundNotification)
            .sink { [weak self] _ in self?.resume() }
            .store(in: &appEvents)
        // The client tries again by itself too, but by now it may be waiting for half a minute.
        NetworkMonitor.shared.$isConnected
            .removeDuplicates()
            .dropFirst()
            .filter { $0 }
            .sink { [weak self] _ in self?.open() }
            .store(in: &appEvents)
    }

    // MARK: - Connection

    func connect(to server: APIClientConfiguration) {
        self.server = server
        open()
    }

    func disconnect() {
        server = nil
        close()
        state = .disconnected
    }

    /// The server only sends a channel's messages to those who ask. Ask again after every
    /// reconnect.
    func subscribeToChannel(_ conversationId: String) {
        client?.subscribeToChannel(conversationId)
    }

    private func open() {
        guard let server, !isInBackground else { return }
        close()

        let client = makeClient(server)
        self.client = client
        client.connect()
        client.connectionStateSubject
            .sink { [weak self] in self?.state = $0 }
            .store(in: &clientEvents)
        client.messageSubject
            .sink { [weak self] in self?.handle($0) }
            .store(in: &clientEvents)
    }

    private func close() {
        clientEvents = []
        client?.disconnect()
        client = nil
    }

    /// iOS cuts the connections of an app in the background without telling it.
    private func pause() {
        isInBackground = true
        guard server != nil else { return }
        close()
        state = .connecting
    }

    private func resume() {
        isInBackground = false
        open()
    }

    // MARK: - Events

    private func handle(_ event: WsServerMessage) {
        if let message = PersistentMessage(live: event) {
            incomingMessage.send(message)
        } else if event.type == "agent_status", let agent = event.from {
            agentStatusChange.send(agent)
        } else if event.type.hasPrefix("question:") {
            questionChange.send()
        } else if event.type == "claude_session", let session = event.claudeSession {
            sessionChange.send(session)
        } else if event.type == "session_prompt", let prompt = event.sessionPrompt {
            promptChange.send(prompt)
        }
    }
}
