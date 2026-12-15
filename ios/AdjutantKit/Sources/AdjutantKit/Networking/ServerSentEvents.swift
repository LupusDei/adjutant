import Foundation

/// One event from the server's live stream.
public struct ServerSentEvent: Equatable, Sendable {
    public let event: String
    public let data: String

    public init(event: String, data: String) {
        self.event = event
        self.data = data
    }
}

/// The events in a `text/event-stream`, as its bytes arrive.
///
/// It reads bytes rather than lines because `URLSession.AsyncBytes.lines` leaves out blank
/// lines, and a blank line is what ends an event.
public struct ServerSentEvents<Bytes: AsyncSequence>: AsyncSequence where Bytes.Element == UInt8 {
    public typealias Element = ServerSentEvent

    private let bytes: Bytes

    public init(_ bytes: Bytes) {
        self.bytes = bytes
    }

    public func makeAsyncIterator() -> AsyncIterator {
        AsyncIterator(bytes: bytes.makeAsyncIterator())
    }

    public struct AsyncIterator: AsyncIteratorProtocol {
        fileprivate var bytes: Bytes.AsyncIterator
        private var parser = ServerSentEventParser()

        fileprivate init(bytes: Bytes.AsyncIterator) {
            self.bytes = bytes
        }

        public mutating func next() async throws -> ServerSentEvent? {
            while let byte = try await bytes.next() {
                if let event = parser.append(byte) { return event }
            }
            return nil
        }
    }
}

private struct ServerSentEventParser {
    private var line: [UInt8] = []
    private var event: String?
    private var data: [String] = []

    /// Takes the next byte. Returns an event when this byte completes one.
    mutating func append(_ byte: UInt8) -> ServerSentEvent? {
        guard byte == UInt8(ascii: "\n") else {
            line.append(byte)
            return nil
        }
        if line.last == UInt8(ascii: "\r") { line.removeLast() }
        defer { line.removeAll(keepingCapacity: true) }

        if line.isEmpty { return finishEvent() }
        readField(String(decoding: line, as: UTF8.self))
        return nil
    }

    private mutating func readField(_ line: String) {
        // A line that starts with a colon is a comment. The server sends them as heartbeats.
        guard let colon = line.firstIndex(of: ":"), colon != line.startIndex else { return }
        let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        switch line[..<colon] {
        case "event": event = value
        case "data": data.append(value)
        default: break
        }
    }

    private mutating func finishEvent() -> ServerSentEvent? {
        defer {
            event = nil
            data = []
        }
        guard !data.isEmpty else { return nil }
        return ServerSentEvent(event: event ?? "message", data: data.joined(separator: "\n"))
    }
}
