import AdjutantKit
import Foundation
@testable import AdjutantUI

/// Answers the chat's requests from memory, and remembers them.
final class ChatServerStub: @unchecked Sendable {
    struct Sent: Decodable, Equatable {
        let to: String
        let body: String
        let attachmentIds: [String]?
    }

    private let lock = NSRecursiveLock()
    private var log: [URLRequest] = []

    /// All messages of all chats, the oldest first.
    var messages: [PersistentMessage] = []
    var agents: [CrewMember] = []
    var unread: [String: Int] = [:]
    /// Nobody answers.
    var isDown = false
    /// What every request is answered with instead.
    var failure: (status: Int, message: String)?
    /// While locked, requests stay without an answer.
    let gate = NSLock()

    lazy var client: APIClient = {
        // An address of its own, because a test before this one may still be asking something.
        let host = "\(UUID().uuidString.lowercased()).test"
        MockURLProtocol.mockHandler = { [weak self] request in
            guard let self, request.url?.host == host else { throw URLError(.cancelled) }
            return try self.answer(request)
        }
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        return APIClient(
            configuration: APIClientConfiguration(baseURL: URL(string: "http://\(host)/api")!, retryPolicy: .none),
            urlSessionConfiguration: session
        )
    }()

    // MARK: - What has been asked

    /// Such as `GET /messages/unread`.
    var requests: [String] {
        lock.withLock { log.map { "\($0.httpMethod!) \($0.url!.path.dropFirst("/api".count))" } }
    }

    func parameters(of request: String) -> [[String: String]] {
        lock.withLock {
            zip(requests, log).filter { $0.0 == request }.map { _, sent in
                let items = URLComponents(url: sent.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
                return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
            }
        }
    }

    private(set) var sent: [Sent] = []

    // MARK: - Answers

    private func answer(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        lock.withLock { log.append(request) }
        gate.withLock {}
        return try lock.withLock {
            if isDown { throw URLError(.cannotConnectToHost) }
            if let failure {
                return try MockURLProtocol.mockError(
                    statusCode: failure.status, code: "FAILED", message: failure.message
                )(request)
            }
            let parameters = self.parameters(of: requests.last!).last ?? [:]
            switch requests.last! {
            case "GET /agents":
                return try MockURLProtocol.mockSuccess(data: agents)(request)
            case "GET /messages/unread":
                let counts = unread.map { UnreadCount(agentId: $0.key, count: $0.value) }
                return try MockURLProtocol.mockSuccess(data: UnreadCountsResponse(counts: counts))(request)
            case "PATCH /messages/read-all":
                unread[parameters["agentId"]!] = nil
                return try MockURLProtocol.mockSuccess(data: SuccessResponse(read: true))(request)
            case "GET /messages/search":
                let found = messages.filter {
                    $0.conversationId == parameters["conversationId"] && $0.body.contains(parameters["q"]!)
                }
                return try MockURLProtocol.mockSuccess(
                    data: MessagesListResponse(items: found, total: found.count, hasMore: false)
                )(request)
            case "POST /uploads":
                let id = "upload-\(requests.filter { $0 == "POST /uploads" }.count)"
                return try MockURLProtocol.mockSuccess(
                    data: UploadResult(id: id, filename: "\(id).png", mimeType: "image/png", sizeBytes: 5)
                )(request)
            case "POST /messages":
                let message = try JSONDecoder().decode(Sent.self, from: MockURLProtocol.getBodyData(from: request)!)
                sent.append(message)
                return try MockURLProtocol.mockSuccess(
                    data: SendChatMessageResponse(messageId: "sent-\(sent.count)", timestamp: "2026-12-15T12:00:00Z")
                )(request)
            case "GET /personas":
                return try MockURLProtocol.mockSuccess(data: [Persona]())(request)
            case let path where path.hasPrefix("DELETE /sessions/"):
                return try MockURLProtocol.mockSuccess(data: ["killed": true])(request)
            case let path where path.hasPrefix("GET /conversations/"):
                let conversation = path.split(separator: "/")[2]
                let all = messages.filter { $0.conversationId.map { $0 == conversation } ?? false }
                let end = parameters["beforeId"].flatMap { id in all.firstIndex { $0.id == id } } ?? all.count
                let start = max(0, end - (parameters["limit"].flatMap(Int.init) ?? 50))
                return try MockURLProtocol.mockSuccess(
                    data: MessagesListResponse(items: Array(all[start..<end]), total: all.count, hasMore: start > 0)
                )(request)
            default:
                return try MockURLProtocol.mockError(statusCode: 404, code: "NOT_FOUND", message: requests.last!)(request)
            }
        }
    }
}

// MARK: - Sample data

extension PersistentMessage {
    /// A message between the user and an agent, as the server has it.
    static func sample(
        _ id: String, from sender: String, to recipient: String = "user", _ body: String = "Hello",
        at time: String = "2026-12-15T10:00:00Z", status: DeliveryStatus = .read
    ) -> PersistentMessage {
        PersistentMessage(
            id: id,
            agentId: sender,
            recipient: recipient,
            role: sender == "user" ? .user : .agent,
            body: body,
            deliveryStatus: status,
            conversationId: Conversation.directId(with: sender == "user" ? recipient : sender),
            createdAt: time,
            updatedAt: time
        )
    }
}

extension CrewMember {
    static func sample(
        _ name: String, _ status: CrewMemberStatus = .idle, doing task: String? = nil,
        sessionId: String? = nil, injectable: Bool? = nil, personaId: String? = nil
    ) -> CrewMember {
        CrewMember(
            id: name, name: name, type: .agent, status: status, currentTask: task,
            sessionId: sessionId, personaId: personaId, injectable: injectable
        )
    }
}

// MARK: - A live connection without a server

/// Makes the connections that the chat asks for. None of them reaches anything, so a test says
/// itself what happens on them.
@MainActor
final class LiveConnectionStub {
    private(set) var clients: [WebSocketClient] = []
    lazy var connection = LiveConnection(makeClient: { [unowned self] _ in
        let client = WebSocketClient(baseURL: URL(string: "http://127.0.0.1:9/api")!, firstRetryDelay: 3600)
        clients.append(client)
        return client
    })

    /// Lets the latest connection succeed.
    func connect() async {
        await waitUntil { if case .reconnecting = self.clients.last?.connectionStateSubject.value { true } else { false } }
        clients.last?.connectionStateSubject.send(.connected)
    }

    func lose() {
        clients.last?.connectionStateSubject.send(.reconnecting(attempt: 1))
    }

    func receive(_ message: PersistentMessage) {
        clients.last?.messageSubject.send(WsServerMessage(
            type: "chat_message",
            id: message.id,
            from: message.agentId,
            to: message.recipient,
            body: message.body,
            timestamp: message.createdAt,
            conversationId: message.conversationId
        ))
    }
}

// MARK: - The chat itself

extension ChatViewModel {
    /// A chat without anything from an earlier visit, and that leaves nothing behind.
    static func sample(
        server: ChatServerStub,
        live: LiveConnectionStub? = nil,
        speechService: (any SpeechRecognitionServiceProtocol)? = nil,
        outbox: Outbox? = nil,
        cache: ResponseCache? = nil,
        recipient: String? = nil
    ) -> ChatViewModel {
        ResponseCache().clear()
        let defaults = UserDefaults(suiteName: "ChatTests")!
        defaults.removePersistentDomain(forName: "ChatTests")
        defaults.set(recipient, forKey: "lastChatRecipient")
        return ChatViewModel(
            apiClient: server.client,
            speechService: speechService,
            live: (live ?? LiveConnectionStub()).connection,
            outbox: outbox ?? Outbox(file: nil),
            cache: cache ?? ResponseCache(),
            defaults: defaults
        )
    }
}
