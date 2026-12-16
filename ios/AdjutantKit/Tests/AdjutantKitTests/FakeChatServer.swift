import Foundation
import Network
import XCTest

/// Stands in for the server's `/ws/chat`: it lets clients log in, and you decide the rest.
final class FakeChatServer: @unchecked Sendable {
    var acceptsKey = true
    /// A server that is gone without a word doesn't. Only counts when you set it before `start`.
    var answersPings = true
    /// The headers of the last request that opened a connection.
    private(set) var upgradeHeaders: [String: String] = [:]

    private let queue = DispatchQueue(label: "FakeChatServer")
    private var listener: NWListener?
    private var connections: [NWConnection] = []
    private var port = NWEndpoint.Port.any

    var url: URL { URL(string: "http://127.0.0.1:\(port)/api")! }

    /// Starts the server, the second time on the same port as before.
    func start() async throws {
        let parameters = NWParameters.tcp
        parameters.allowLocalEndpointReuse = true
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
        let webSocket = NWProtocolWebSocket.Options()
        webSocket.autoReplyPing = answersPings
        webSocket.maximumMessageSize = 64 * 1024 * 1024
        webSocket.setClientRequestHandler(queue) { [weak self] _, headers in
            self?.upgradeHeaders = Dictionary(headers.map { ($0.name.lowercased(), $0.value) }) { _, last in last }
            return NWProtocolWebSocket.Response(status: .accept, subprotocol: nil)
        }
        parameters.defaultProtocolStack.applicationProtocols.insert(webSocket, at: 0)

        let listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { [weak self] in self?.accept($0) }
        try await withCheckedThrowingContinuation { (started: CheckedContinuation<Void, Error>) in
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    listener.stateUpdateHandler = nil
                    started.resume()
                case .failed(let error):
                    listener.stateUpdateHandler = nil
                    started.resume(throwing: error)
                default:
                    break
                }
            }
            listener.start(queue: queue)
        }
        self.listener = listener
        port = listener.port ?? port
    }

    func stop() {
        queue.sync {
            listener?.cancel()
            connections.forEach { $0.forceCancel() }
            connections = []
        }
    }

    func send(_ message: [String: Any]) {
        queue.sync { connections.forEach { send(message, to: $0) } }
    }

    private func accept(_ connection: NWConnection) {
        connections.append(connection)
        connection.start(queue: queue)
        send(["type": "auth_challenge"], to: connection)
        receive(from: connection)
    }

    private func receive(from connection: NWConnection) {
        connection.receiveMessage { [weak self] data, _, _, error in
            guard let self, let data, error == nil else { return }
            let message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            if message?["type"] as? String == "auth_response" {
                send(
                    acceptsKey
                        ? ["type": "connected", "lastSeq": 0]
                        : ["type": "error", "code": "auth_failed", "message": "Invalid API key"],
                    to: connection
                )
            }
            receive(from: connection)
        }
    }

    private func send(_ message: [String: Any], to connection: NWConnection) {
        let data = try! JSONSerialization.data(withJSONObject: message)
        let context = NWConnection.ContentContext(
            identifier: "text", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)]
        )
        connection.send(content: data, contentContext: context, completion: .idempotent)
    }
}
