import Foundation

/// The times in the server's answers. Most look like "2026-12-15T18:00:00.000Z", and those straight
/// from its database like "2026-12-15 18:00:00". Both are UTC.
public enum ServerTime {
    public static func date(from text: String) -> Date? {
        let isFromDatabase = text.count == 19 && !text.contains("T")
        let iso = isFromDatabase ? text.replacingOccurrences(of: " ", with: "T") + "Z" : text
        return withFraction.date(from: iso) ?? wholeSeconds.date(from: iso)
    }

    /// How long ago it was, such as "5 min. ago". A text that isn't a time stays as it is.
    public static func age(of text: String, now: Date = Date()) -> String {
        guard let date = date(from: text) else { return text }
        // Otherwise something new would be from "in 0 sec." as soon as the two clocks differ.
        if now.timeIntervalSince(date) < 60 { return "just now" }
        return relative.localizedString(for: date, relativeTo: now)
    }

    private static let withFraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let wholeSeconds = ISO8601DateFormatter()

    private static let relative: RelativeDateTimeFormatter = {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter
    }()
}
