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
    // Session v2 fields
    public var sessionId: String?
    public var text: String?
    public var approved: Bool?
    public var replay: Bool?

    public init(
        type: String,
        apiKey: String? = nil,
        conversationId: String? = nil,
        sessionId: String? = nil,
        text: String? = nil,
        approved: Bool? = nil,
        replay: Bool? = nil
    ) {
        self.type = type
        self.apiKey = apiKey
        self.conversationId = conversationId
        self.sessionId = sessionId
        self.text = text
        self.approved = approved
        self.replay = replay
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
    // Session v2 fields
    public let output: String?
    public let data: String?
    public let buffer: [String]?
    public let status: String?
    public let name: String?
    public let events: [OutputEventDTO]?
    public let raw: String?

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
        output: String? = nil,
        data: String? = nil,
        buffer: [String]? = nil,
        status: String? = nil,
        name: String? = nil,
        events: [OutputEventDTO]? = nil,
        raw: String? = nil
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
        self.output = output
        self.data = data
        self.buffer = buffer
        self.status = status
        self.name = name
        self.events = events
        self.raw = raw
    }
}

// MARK: - Output Event DTO

/// Flat DTO for structured output events from the backend OutputParser.
public struct OutputEventDTO: Decodable, Equatable {
    public let type: String
    public let content: String?
    public let tool: String?
    public let input: [String: String]?
    public let output: String?
    public let truncated: Bool?
    public let state: String?
    public let action: String?
    public let details: String?
    public let message: String?
    public let data: String?
    public let requestId: String?
    public let cost: Double?
}

// MARK: - Session Event Types

/// Event emitted when raw session output arrives (terminal view)
public struct SessionOutputEvent: Equatable {
    public let sessionId: String
    public let output: String

    public init(sessionId: String, output: String) {
        self.sessionId = sessionId
        self.output = output
    }
}

/// Event emitted when structured output events arrive (chat view)
public struct SessionEventsEvent: Equatable {
    public let sessionId: String
    public let events: [OutputEventDTO]

    public init(sessionId: String, events: [OutputEventDTO]) {
        self.sessionId = sessionId
        self.events = events
    }
}

/// Event emitted when a session connection is confirmed
public struct SessionConnectedEvent: Equatable {
    public let sessionId: String
    public let buffer: [String]

    public init(sessionId: String, buffer: [String]) {
        self.sessionId = sessionId
        self.buffer = buffer
    }
}

/// Event emitted when a session status changes
public struct SessionStatusEvent: Equatable {
    public let sessionId: String
    public let status: String
    public let name: String?

    public init(sessionId: String, status: String, name: String? = nil) {
        self.sessionId = sessionId
        self.status = status
        self.name = name
    }
}

// MARK: - Connection State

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

    // Session v2 publishers
    public let sessionOutputSubject = PassthroughSubject<SessionOutputEvent, Never>()
    public let sessionEventsSubject = PassthroughSubject<SessionEventsEvent, Never>()
    public let sessionConnectedSubject = PassthroughSubject<SessionConnectedEvent, Never>()
    public let sessionDisconnectedSubject = PassthroughSubject<String, Never>()
    public let sessionStatusSubject = PassthroughSubject<SessionStatusEvent, Never>()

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

    // MARK: - Session v2 API

    /// Connect to a session to start receiving output.
    public func sendSessionConnect(sessionId: String, replay: Bool = false) {
        let msg = WsClientMessage(type: "session_connect", sessionId: sessionId, replay: replay)
        send(msg)
    }

    /// Disconnect from a session.
    public func sendSessionDisconnect(sessionId: String) {
        let msg = WsClientMessage(type: "session_disconnect", sessionId: sessionId)
        send(msg)
    }

    /// Send text input to a session.
    public func sendSessionInput(sessionId: String, text: String) {
        let msg = WsClientMessage(type: "session_input", sessionId: sessionId, text: text)
        send(msg)
    }

    /// Send interrupt (Ctrl-C) to a session.
    public func sendSessionInterrupt(sessionId: String) {
        let msg = WsClientMessage(type: "session_interrupt", sessionId: sessionId)
        send(msg)
    }

    /// Send a permission response to a session.
    public func sendSessionPermissionResponse(sessionId: String, approved: Bool) {
        let msg = WsClientMessage(
            type: "session_permission_response",
            sessionId: sessionId,
            approved: approved
        )
        send(msg)
    }

    // MARK: - Private: Connection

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

        // Session v2 message types
        case "session_connected":
            if let sessionId = msg.sessionId {
                sessionConnectedSubject.send(SessionConnectedEvent(
                    sessionId: sessionId,
                    buffer: msg.buffer ?? []
                ))
            }

        case "session_disconnected":
            if let sessionId = msg.sessionId {
                sessionDisconnectedSubject.send(sessionId)
            }

        case "session_output":
            if let sessionId = msg.sessionId, let events = msg.events, !events.isEmpty {
                sessionEventsSubject.send(SessionEventsEvent(
                    sessionId: sessionId,
                    events: events
                ))
            }

        case "session_raw":
            if let sessionId = msg.sessionId, let output = msg.data ?? msg.output {
                sessionOutputSubject.send(SessionOutputEvent(
                    sessionId: sessionId,
                    output: output
                ))
            }

        case "session_status":
            if let sessionId = msg.sessionId, let status = msg.status {
                sessionStatusSubject.send(SessionStatusEvent(
                    sessionId: sessionId,
                    status: status,
                    name: msg.name
                ))
            }

        case "session_ended":
            if let sessionId = msg.sessionId {
                sessionDisconnectedSubject.send(sessionId)
            }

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
