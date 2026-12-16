import Foundation

/// The user's messages that haven't reached the server: the ones on their way, and the ones
/// that failed. They are kept in a file, so none is lost when the app is closed.
public final class Outbox {
    public struct Message: Codable, Identifiable, Equatable, Sendable {
        public let id: String
        public let agentId: String
        public let text: String
        public let pictures: [PendingAttachment]
        public let writtenAt: Date
        public fileprivate(set) var hasFailed = false
    }

    public private(set) var messages: [Message]
    private let file: URL?

    /// - Parameter file: Where the messages are kept. Nil keeps them in memory only.
    public init(file: URL?) {
        self.file = file
        messages = file
            .flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONDecoder().decode([Message].self, from: $0) } ?? []
        // What was on its way when the app was closed isn't any more.
        for index in messages.indices { messages[index].hasFailed = true }
    }

    public func add(_ text: String, pictures: [PendingAttachment], to agentId: String, now: Date = Date()) -> Message {
        let message = Message(
            id: "local-\(UUID().uuidString)", agentId: agentId, text: text, pictures: pictures, writtenAt: now
        )
        messages.append(message)
        save()
        return message
    }

    public func fail(_ id: String) {
        guard let index = messages.firstIndex(where: { $0.id == id }) else { return }
        messages[index].hasFailed = true
        save()
    }

    /// Returns the message to send again, or nil if it hasn't failed.
    public func retry(_ id: String) -> Message? {
        guard let index = messages.firstIndex(where: { $0.id == id && $0.hasFailed }) else { return nil }
        messages[index].hasFailed = false
        return messages[index]
    }

    public func remove(_ id: String) {
        let count = messages.count
        messages.removeAll { $0.id == id }
        if messages.count != count { save() }
    }

    /// Removes what turns out to have arrived. When the connection breaks before the server's
    /// answer, sending looks like it failed.
    ///
    /// - Parameter arrived: Messages that the server has and that weren't known before.
    public func removeDelivered(_ arrived: [PersistentMessage]) {
        for message in arrived where message.isFromUser {
            let match = messages.last {
                $0.agentId == message.recipient
                    && $0.text == message.body
                    && $0.pictures.count == message.imageAttachments.count
                    // The server's clock isn't quite the same, and it counts whole seconds.
                    && $0.writtenAt.timeIntervalSince(message.date ?? .distantPast) < 5
            }
            if let match { remove(match.id) }
        }
    }

    private func save() {
        guard let file else { return }
        guard !messages.isEmpty else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        do {
            try FileManager.default.createDirectory(
                at: file.deletingLastPathComponent(), withIntermediateDirectories: true
            )
            try JSONEncoder().encode(messages).write(to: file, options: .atomic)
        } catch {
            print("[Outbox] Unsent messages can't be kept: \(error.localizedDescription)")
        }
    }
}

extension Outbox.Message {
    /// What the chat shows until the server has the message.
    public var preview: PersistentMessage {
        message(
            id: id,
            time: ISO8601DateFormatter().string(from: writtenAt),
            status: hasFailed ? .failed : .sending,
            pictures: pictures.map {
                UploadResult(id: $0.previewId, filename: $0.filename, mimeType: $0.mimeType, sizeBytes: $0.data.count)
            }
        )
    }

    /// What the chat shows once the server has it.
    public func delivered(_ answer: SendChatMessageResponse, uploads: [UploadResult]) -> PersistentMessage {
        message(id: answer.messageId, time: answer.timestamp, status: .delivered, pictures: uploads)
    }

    private func message(
        id: String, time: String, status: DeliveryStatus, pictures: [UploadResult]
    ) -> PersistentMessage {
        PersistentMessage(
            id: id,
            agentId: "user",
            recipient: agentId,
            role: .user,
            body: text,
            deliveryStatus: status,
            conversationId: Conversation.directId(with: agentId),
            createdAt: time,
            updatedAt: time,
            attachments: pictures.map {
                MessageAttachment(
                    id: $0.id, messageId: id, filename: $0.filename,
                    mimeType: $0.mimeType, sizeBytes: $0.sizeBytes, createdAt: time
                )
            }
        )
    }
}
