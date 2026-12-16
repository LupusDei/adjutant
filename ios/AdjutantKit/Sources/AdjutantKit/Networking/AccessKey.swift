import Foundation

/// The access key that Adjutant wants from every device but the Mac it runs on.
///
/// Through Tailscale, the app reaches Adjutant's gate, which lets nothing through without a valid
/// key: no request, no live connection, no picture and no page. The app sends it as
/// `Authorization: Bearer <key>`. Pages in a web view load their own files, which can't carry that
/// header, so they get the same cookie that the gate gives a browser.
public enum AccessKey {
    /// The cookie in which the gate keeps the key for a browser.
    public static let cookieName = "adjutant_key"

    /// What the app says when Adjutant turns it away for the key.
    public static let problem =
        "The access key is missing or wrong. Enter it in Settings, under Adjutant Servers: Manage, then Edit."

    /// Adds the key to a request, if there is one.
    public static func authorize(_ request: inout URLRequest, with key: String?) {
        guard let key = key?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty else { return }
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
    }

    /// The cookie with the key, for a web view that shows pages from `url`. Over HTTPS it is only
    /// ever sent over HTTPS.
    public static func cookie(_ key: String?, for url: URL) -> HTTPCookie? {
        guard let key = key?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty,
              let host = url.host else { return nil }
        var properties: [HTTPCookiePropertyKey: Any] = [
            .name: cookieName,
            .value: key,
            .domain: host,
            .path: "/",
            HTTPCookiePropertyKey("HttpOnly"): "TRUE",
            .sameSitePolicy: HTTPCookieStringPolicy.sameSiteStrict,
        ]
        if url.scheme == "https" { properties[.secure] = "TRUE" }
        return HTTPCookie(properties: properties)
    }
}
