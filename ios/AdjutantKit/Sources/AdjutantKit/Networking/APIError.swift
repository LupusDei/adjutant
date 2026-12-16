import Foundation

/// Errors that can occur during API requests
public enum APIClientError: Error, Equatable {
    /// There was no connection, so the server can't have got the request.
    case cannotConnect(String)
    /// The connection broke. The server may have got the request or not.
    case networkError(String)
    /// Server returned an error response
    case serverError(ApiError)
    /// Failed to decode the response
    case decodingError(String)
    /// Request timed out
    case timeout
    /// Invalid URL or request configuration
    case invalidRequest(String)
    /// Request was cancelled
    case cancelled
    /// HTTP error with status code
    case httpError(statusCode: Int, message: String)
    /// Rate limited - should retry after delay
    case rateLimited(retryAfter: TimeInterval?)
    /// Unauthorized - invalid or missing API key (401)
    case unauthorized

    /// Whether it may work when tried again.
    public var isRetryable: Bool {
        switch self {
        case .cannotConnect, .networkError, .timeout, .rateLimited:
            return true
        case .serverError(let apiError):
            return apiError.code == ApiErrorCode.internalError.rawValue ||
                   apiError.code == ApiErrorCode.timeout.rawValue
        case .httpError(let statusCode, _):
            return statusCode >= 500 || statusCode == 429
        case .decodingError, .invalidRequest, .cancelled, .unauthorized:
            return false
        }
    }

    /// Whether the server didn't answer.
    public var isConnectionProblem: Bool {
        switch self {
        case .cannotConnect, .networkError, .timeout: return true
        default: return false
        }
    }

    /// Whether the server has certainly done nothing yet.
    var isCertainlyUndelivered: Bool {
        switch self {
        case .cannotConnect, .rateLimited: return true
        default: return false
        }
    }

    public var localizedDescription: String {
        switch self {
        case .cannotConnect(let message), .networkError(let message):
            return "Network error: \(message)"
        case .serverError(let error):
            return error.message
        case .decodingError(let message):
            return "Decoding error: \(message)"
        case .timeout:
            return "Request timed out"
        case .invalidRequest(let message):
            return "Invalid request: \(message)"
        case .cancelled:
            return "Request was cancelled"
        case .httpError(let statusCode, let message):
            return "HTTP \(statusCode): \(message)"
        case .rateLimited(let retryAfter):
            if let delay = retryAfter {
                return "Rate limited. Retry after \(Int(delay)) seconds"
            }
            return "Rate limited"
        case .unauthorized:
            return "Unauthorized. Check your API key."
        }
    }
}

extension APIClientError: LocalizedError {
    public var errorDescription: String? {
        localizedDescription
    }
}
