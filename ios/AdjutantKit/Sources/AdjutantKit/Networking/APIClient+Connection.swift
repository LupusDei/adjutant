import Foundation

/// Why Adjutant can't be used at an address.
public enum ConnectionProblem: Equatable, Sendable {
    case noAnswer(reason: String)
    /// Another program has this address.
    case notAdjutant
    /// Adjutant is there, and wants an API key or a different one.
    case needsKey
    /// Adjutant is there, and says why it won't answer.
    case refused(reason: String)

    public var message: String {
        switch self {
        case .noAnswer(let reason):
            return "No answer. Is Tailscale on, on this device and on the computer? (\(reason))"
        case .notAdjutant:
            return "Something else answers at this address, not Adjutant. Check the port, the number at the end."
        case .needsKey:
            return "This server wants an API key."
        case .refused(let reason):
            return reason
        }
    }
}

extension APIClient {
    /// Whether Adjutant can be used at this client's address. Nil means that it can.
    ///
    /// It asks for something that only Adjutant has. Other web servers answer too, and many of them
    /// have a page for every path.
    public func connectionProblem() async -> ConnectionProblem? {
        do {
            let _: EmptyResponse = try await requestWithEnvelope(.get, path: "/status")
            return nil
        } catch APIClientError.unauthorized {
            return .needsKey
        } catch APIClientError.serverError(let error) {
            return .refused(reason: error.message)
        } catch APIClientError.cannotConnect(let reason) {
            return .noAnswer(reason: reason)
        } catch APIClientError.networkError(let reason) {
            return .noAnswer(reason: reason)
        } catch APIClientError.timeout {
            return .noAnswer(reason: "It took too long.")
        } catch {
            return .notAdjutant
        }
    }
}
