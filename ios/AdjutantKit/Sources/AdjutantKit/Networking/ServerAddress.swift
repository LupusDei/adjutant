import Foundation

extension URL {
    /// The address of Adjutant's API, made from what somebody typed or copied. Nil if there is no
    /// address in it.
    ///
    /// The API is always at `/api`. Whatever else follows the name and the port comes from a browser,
    /// where the address was copied, and is dropped.
    public init?(serverAddress typed: String) {
        let typed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let address = URLComponents(string: typed.contains("://") ? typed : "https://\(typed)"),
              let host = address.host, !host.isEmpty else { return nil }

        var api = URLComponents()
        api.scheme = address.scheme
        api.host = host
        api.port = address.port
        api.path = "/api"
        guard let url = api.url else { return nil }
        self = url
    }
}
