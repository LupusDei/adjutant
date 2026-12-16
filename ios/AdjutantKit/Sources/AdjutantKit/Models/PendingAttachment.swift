import Foundation

/// A picture that the user has chosen, before it is uploaded.
public struct PendingAttachment: Codable, Identifiable, Equatable, Sendable {
    public let id: UUID
    public let data: Data
    public let filename: String
    /// Such as `image/png`.
    public let mimeType: String

    public init(id: UUID = UUID(), data: Data, filename: String, mimeType: String) {
        self.id = id
        self.data = data
        self.filename = filename
        self.mimeType = mimeType
    }

    /// Stands in for the id that the server gives a picture once it is uploaded.
    public var previewId: String { "local-att-\(id.uuidString)" }
}
