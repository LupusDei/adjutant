import Foundation
import Combine

// MARK: - WebSocket Message Types

/// Messages sent from client to server
public struct WsClientMessage: Encodable {
    public let type: String
    public var apiKey: String?
    /// Conversation id for `subscribe`/`unsubscribe` room-scoped fan-out
    /// (adj-164.6). Matches the server's `handleSubscribe`/`handleUnsubscribe`.
    public var conversationId: String?

    public init(type: String, apiKey: String? = nil, conversationId: String? = nil) {
        self.type = type
        self.apiKey = apiKey
        self.conversationId = conversationId
    }
}

/// Messages received from server
public struct WsServerMessage: Decodable, Equatable {
    public let type: String
    public let id: String?
    public let seq: Int?
    public let from: String?
    public let to: String?
    public let body: String?
    public let timestamp: String?
    public let threadId: String?
    /// The direct conversation or channel of a `chat_message`. Announcements come without.
    public let conversationId: String?
    /// The pictures of a `chat_message`.
    public let attachments: [MessageAttachment]?
    public let replyTo: String?
    public let messageId: String?
    public let state: String?
    public let code: String?
    public let message: String?
    public let relatedId: String?
    public let sessionId: String?
    public let lastSeq: Int?
    public let serverTime: String?
    public let missed: [WsServerMessage]?
    public let status: String?
    /// A Claude session that started, changed or ended (`claude_session`).
    public let claudeSession: ClaudeSession?
    /// A permission prompt or question that came, was answered or was settled (`session_prompt`).
    public let sessionPrompt: SessionPrompt?

    public init(
        type: String,
        id: String? = nil,
        seq: Int? = nil,
        from: String? = nil,
        to: String? = nil,
        body: String? = nil,
        timestamp: String? = nil,
        threadId: String? = nil,
        conversationId: String? = nil,
        attachments: [MessageAttachment]? = nil,
        replyTo: String? = nil,
        messageId: String? = nil,
        state: String? = nil,
        code: String? = nil,
        message: String? = nil,
        relatedId: String? = nil,
        sessionId: String? = nil,
        lastSeq: Int? = nil,
        serverTime: String? = nil,
        missed: [WsServerMessage]? = nil,
        status: String? = nil,
        claudeSession: ClaudeSession? = nil,
        sessionPrompt: SessionPrompt? = nil
    ) {
        self.type = type
        self.id = id
        self.seq = seq
        self.from = from
        self.to = to
        self.body = body
        self.timestamp = timestamp
        self.threadId = threadId
        self.conversationId = conversationId
        self.attachments = attachments
        self.replyTo = replyTo
        self.messageId = messageId
        self.state = state
        self.code = code
        self.message = message
        self.relatedId = relatedId
        self.sessionId = sessionId
        self.lastSeq = lastSeq
        self.serverTime = serverTime
        self.missed = missed
        self.status = status
        self.claudeSession = claudeSession
        self.sessionPrompt = sessionPrompt
    }
}

public enum WebSocketConnectionState: Equatable {
    /// Not connected, and not trying to.
    case disconnected
    case connecting
    case authenticating
    case connected
    /// The connection broke or couldn't be made. The next attempt follows by itself.
    case reconnecting(attempt: Int)
}

// MARK: - WebSocket Client

/// The live connection to the server. It logs in, and connects again when the connection breaks.
/// What the server sent in between is lost, so load everything again after a reconnect.
@MainActor
public final class WebSocketClient {
    // MARK: - Publishers

    public let messageSubject = PassthroughSubject<WsServerMessage, Never>()
    public let connectionStateSubject = CurrentValueSubject<WebSocketConnectionState, Never>(.disconnected)

    // MARK: - Private State

    private let baseURL: URL
    private let apiKey: String?
    private let firstRetryDelay: TimeInterval
    private let checkInterval: TimeInterval
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    private let session = URLSession(configuration: .default)
    private var socket: URLSessionWebSocketTask?
    private var failedAttempts = 0
    private var nextAttempt: Task<Void, Never>?
    private var checks: Task<Void, Never>?
    private var hasAnsweredCheck = false

    // MARK: - Init

    /// - Parameters:
    ///   - baseURL: The address of the API, such as `http://localhost:4201/api`.
    ///   - firstRetryDelay: The wait before connecting again. It doubles with every attempt
    ///     that fails, up to 30 seconds.
    ///   - checkInterval: How often to check that the server still answers.
    public init(
        baseURL: URL, apiKey: String? = nil, firstRetryDelay: TimeInterval = 1, checkInterval: TimeInterval = 15
    ) {
        self.baseURL = baseURL
        self.apiKey = apiKey
        self.firstRetryDelay = firstRetryDelay
        self.checkInterval = checkInterval
    }

    deinit {
        nextAttempt?.cancel()
        checks?.cancel()
        session.invalidateAndCancel()
    }

    // MARK: - Public API

    public func connect() {
        guard connectionStateSubject.value == .disconnected else { return }
        failedAttempts = 0
        connectionStateSubject.send(.connecting)
        openSocket()
    }

    public func disconnect() {
        nextAttempt?.cancel()
        checks?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        connectionStateSubject.send(.disconnected)
    }

    /// The server only sends a channel's messages to clients that have asked for them. Ask
    /// again after every reconnect.
    public func subscribeToChannel(_ conversationId: String) {
        send(WsClientMessage(type: "subscribe", conversationId: conversationId))
    }

    public func unsubscribeFromChannel(_ conversationId: String) {
        send(WsClientMessage(type: "unsubscribe", conversationId: conversationId))
    }

    private func openSocket() {
        // Not with `waitsForConnectivity`: it waits for a change in the network, and so never
        // notices that a server is back.
        // Through Tailscale, the gate wants the key before it opens the connection at all.
        var request = URLRequest(url: buildWebSocketURL())
        AccessKey.authorize(&request, with: apiKey)
        let socket = session.webSocketTask(with: request)
        // A message above the limit breaks the connection. The usual limit is 1 MB.
        socket.maximumMessageSize = 16 * 1024 * 1024
        self.socket = socket
        socket.resume()
        receive(from: socket)
        keepChecking(socket)
    }

    /// Notices when the server is gone without closing the connection, such as when the Mac
    /// has gone to sleep.
    private func keepChecking(_ socket: URLSessionWebSocketTask) {
        checks?.cancel()
        checks = Task { [weak self, checkInterval] in
            while true {
                self?.hasAnsweredCheck = false
                socket.sendPing { error in
                    guard error == nil else { return }
                    Task { @MainActor in self?.hasAnsweredCheck = true }
                }
                try? await Task.sleep(nanoseconds: UInt64(checkInterval * 1_000_000_000))
                guard !Task.isCancelled, let self else { return }
                if !self.hasAnsweredCheck {
                    // Receiving fails then, and that connects again.
                    socket.cancel()
                    return
                }
            }
        }
    }

    private func connectLater() {
        socket = nil
        failedAttempts += 1
        connectionStateSubject.send(.reconnecting(attempt: failedAttempts))

        let delay = min(firstRetryDelay * pow(2, Double(failedAttempts - 1)), 30)
        nextAttempt = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.openSocket()
        }
    }

    /// Whether the server turned the connection away for the access key.
    static func wantsKey(_ response: URLResponse?) -> Bool {
        (response as? HTTPURLResponse)?.statusCode == 401
    }

    private func buildWebSocketURL() -> URL {
        var urlString = baseURL.absoluteString
        // Strip /api suffix if present
        if urlString.hasSuffix("/api") {
            urlString = String(urlString.dropLast(4))
        } else if urlString.hasSuffix("/api/") {
            urlString = String(urlString.dropLast(5))
        }
        // Convert http(s) to ws(s)
        urlString = urlString.replacingOccurrences(of: "https://", with: "wss://")
        urlString = urlString.replacingOccurrences(of: "http://", with: "ws://")
        // Append WebSocket path
        if !urlString.hasSuffix("/") {
            urlString += "/"
        }
        urlString += "ws/chat"
        return URL(string: urlString)!
    }

    // MARK: - Private: Message Handling

    private func receive(from socket: URLSessionWebSocketTask) {
        socket.receive { [weak self] result in
            Task { @MainActor [weak self] in
                // One that was closed or replaced has nothing more to say.
                guard let self, socket === self.socket else { return }
                switch result {
                case .success(.string(let text)):
                    self.handle(Data(text.utf8))
                case .success(.data(let data)):
                    self.handle(data)
                case .success:
                    break
                case .failure:
                    if Self.wantsKey(socket.response) {
                        // A missing or wrong key doesn't become right by trying again.
                        self.messageSubject.send(WsServerMessage(type: "error", code: "auth_failed", message: AccessKey.problem))
                        self.disconnect()
                    } else {
                        self.connectLater()
                    }
                    return
                }
                self.receive(from: socket)
            }
        }
    }

    private func handle(_ data: Data) {
        let msg: WsServerMessage
        do {
            msg = try decoder.decode(WsServerMessage.self, from: data)
        } catch {
            print("[WebSocketClient] Skipped a message that can't be read: \(error)")
            return
        }

        switch msg.type {
        case "auth_challenge":
            connectionStateSubject.send(.authenticating)
            send(WsClientMessage(type: "auth_response", apiKey: apiKey ?? ""))

        case "connected":
            failedAttempts = 0
            connectionStateSubject.send(.connected)

        case "error":
            // A wrong key doesn't become right by trying again.
            if msg.code == "auth_failed" { disconnect() }
            messageSubject.send(msg)

        default:
            messageSubject.send(msg)
        }
    }

    private func send(_ msg: WsClientMessage) {
        guard let data = try? encoder.encode(msg) else { return }
        // If it fails, so does receiving, and that connects again.
        socket?.send(.string(String(decoding: data, as: UTF8.self))) { _ in }
    }
}
