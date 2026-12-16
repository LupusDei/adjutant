import Foundation

/// HTTP methods supported by the API client
public enum HTTPMethod: String, Sendable {
    case get = "GET"
    case post = "POST"
    case put = "PUT"
    case delete = "DELETE"
    case patch = "PATCH"
}

/// Configuration for the API client
public struct APIClientConfiguration: Sendable {
    /// Base URL for API requests (e.g., "http://localhost:4201/api")
    public let baseURL: URL
    /// API key for authentication (optional)
    public let apiKey: String?
    /// Default timeout for requests
    public let defaultTimeout: TimeInterval
    /// Timeout for terminal polling (shorter)
    public let terminalTimeout: TimeInterval
    /// Timeout for voice synthesis (longer)
    public let voiceTimeout: TimeInterval
    /// Default retry policy
    public let retryPolicy: RetryPolicy

    public init(
        baseURL: URL,
        apiKey: String? = nil,
        defaultTimeout: TimeInterval = 30.0,
        terminalTimeout: TimeInterval = 10.0,
        voiceTimeout: TimeInterval = 60.0,
        retryPolicy: RetryPolicy = .default
    ) {
        self.baseURL = baseURL
        self.apiKey = apiKey
        self.defaultTimeout = defaultTimeout
        self.terminalTimeout = terminalTimeout
        self.voiceTimeout = voiceTimeout
        self.retryPolicy = retryPolicy
    }

    /// Development configuration
    public static var development: APIClientConfiguration {
        APIClientConfiguration(
            baseURL: URL(string: "http://localhost:4201/api")!
        )
    }
}

/// Main API client for communicating with the Adjutant backend
public actor APIClient {
    public nonisolated let configuration: APIClientConfiguration
    private let session: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder

    public init(configuration: APIClientConfiguration, urlSessionConfiguration: URLSessionConfiguration? = nil) {
        self.configuration = configuration

        let sessionConfig = urlSessionConfiguration ?? URLSessionConfiguration.default
        sessionConfig.timeoutIntervalForRequest = configuration.defaultTimeout
        sessionConfig.timeoutIntervalForResource = configuration.defaultTimeout * 2
        self.session = URLSession(configuration: sessionConfig)

        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    /// Initializer for development
    public init() {
        self.init(configuration: .development)
    }

    // MARK: - Core Request Methods

    /// Perform a request and decode the response.
    ///
    /// A read is tried again when something goes wrong on the way. A change isn't, unless it
    /// can't have arrived: perhaps only the answer got lost, and then it would happen twice.
    public func request<T: Decodable>(
        _ method: HTTPMethod,
        path: String,
        queryItems: [URLQueryItem]? = nil,
        body: (any Encodable)? = nil,
        timeout: TimeInterval? = nil,
        retryPolicy: RetryPolicy? = nil
    ) async throws -> T {
        let request = try makeRequest(
            method,
            path: path,
            queryItems: queryItems,
            body: body.map { try encoder.encode($0) },
            contentType: "application/json",
            timeout: timeout
        )

        let executor = RetryExecutor(policy: retryPolicy ?? configuration.retryPolicy)
        return try await executor.execute {
            let (data, _) = try await self.send(request)
            return try await self.decode(data) as T
        } shouldRetry: { error in
            guard let error = error as? APIClientError else { return false }
            return method == .get ? error.isRetryable : error.isCertainlyUndelivered
        }
    }

    /// Perform a request expecting an ApiResponse envelope
    public func requestWithEnvelope<T: Decodable>(
        _ method: HTTPMethod,
        path: String,
        queryItems: [URLQueryItem]? = nil,
        body: (any Encodable)? = nil,
        timeout: TimeInterval? = nil,
        retryPolicy: RetryPolicy? = nil
    ) async throws -> T {
        let envelope: ApiResponse<T> = try await request(
            method,
            path: path,
            queryItems: queryItems,
            body: body,
            timeout: timeout,
            retryPolicy: retryPolicy
        )

        if envelope.success, let data = envelope.data {
            return data
        } else if let error = envelope.error {
            throw APIClientError.serverError(error)
        } else {
            throw APIClientError.decodingError("Response success=true but no data")
        }
    }

    /// Perform a request that returns raw Data (for audio files)
    public func requestData(
        _ method: HTTPMethod,
        path: String,
        queryItems: [URLQueryItem]? = nil,
        body: Data? = nil,
        contentType: String? = nil,
        timeout: TimeInterval? = nil
    ) async throws -> (data: Data, response: HTTPURLResponse) {
        let request = try makeRequest(
            method, path: path, queryItems: queryItems, body: body, contentType: contentType, timeout: timeout
        )
        return try await send(request, logsAnswer: false)
    }

    // MARK: - Private Helpers

    private func makeRequest(
        _ method: HTTPMethod,
        path: String,
        queryItems: [URLQueryItem]?,
        body: Data?,
        contentType: String?,
        timeout: TimeInterval?
    ) throws -> URLRequest {
        var request = URLRequest(url: try buildURL(path: path, queryItems: queryItems))
        request.httpMethod = method.rawValue
        request.httpBody = body
        request.timeoutInterval = timeout ?? configuration.defaultTimeout
        if let contentType {
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        if let apiKey = configuration.apiKey, !apiKey.isEmpty {
            request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private func buildURL(path: String, queryItems: [URLQueryItem]?) throws -> URL {
        var components = URLComponents(url: configuration.baseURL, resolvingAgainstBaseURL: true)!

        // The ids in it are encoded already, and URLComponents does it again.
        let plainPath = path.removingPercentEncoding ?? path
        components.path += plainPath.hasPrefix("/") ? plainPath : "/\(plainPath)"

        // Add query items
        if let queryItems, !queryItems.isEmpty {
            components.queryItems = queryItems
        }

        guard let url = components.url else {
            throw APIClientError.invalidRequest("Failed to construct URL for path: \(path)")
        }

        return url
    }

    /// Sends the request once. It throws unless the server says that all is well.
    private func send(_ request: URLRequest, logsAnswer: Bool = true) async throws -> (Data, HTTPURLResponse) {
        let url = request.url!
        APILogger.shared.logRequest(
            method: request.httpMethod ?? "",
            url: url,
            headers: request.allHTTPHeaderFields,
            body: request.httpBody
        )

        let startTime = Date()
        let (data, response) = try await performRequest(request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIClientError.invalidRequest("Invalid response type")
        }

        APILogger.shared.logResponse(
            url: url,
            statusCode: httpResponse.statusCode,
            headers: httpResponse.allHeaderFields,
            body: logsAnswer ? data : nil,
            duration: Date().timeIntervalSince(startTime)
        )

        switch httpResponse.statusCode {
        case 200...299:
            return (data, httpResponse)
        case 401:
            throw APIClientError.unauthorized
        case 429:
            throw APIClientError.rateLimited(
                retryAfter: httpResponse.value(forHTTPHeaderField: "Retry-After").flatMap { Double($0) }
            )
        default:
            if let envelope = try? decoder.decode(ApiResponse<EmptyResponse>.self, from: data),
               let error = envelope.error {
                throw APIClientError.serverError(error)
            }
            throw APIClientError.httpError(
                statusCode: httpResponse.statusCode,
                message: HTTPURLResponse.localizedString(forStatusCode: httpResponse.statusCode)
            )
        }
    }

    private func performRequest(_ request: URLRequest) async throws -> (Data, URLResponse) {
        do {
            return try await session.data(for: request)
        } catch let error as URLError {
            switch error.code {
            case .timedOut:
                throw APIClientError.timeout
            case .cancelled:
                throw APIClientError.cancelled
            case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff, .callIsActive,
                 .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost, .secureConnectionFailed:
                throw APIClientError.cannotConnect(error.localizedDescription)
            default:
                throw APIClientError.networkError(error.localizedDescription)
            }
        } catch {
            throw APIClientError.networkError(error.localizedDescription)
        }
    }

    private func decode<T: Decodable>(_ data: Data) throws -> T {
        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            APILogger.shared.logError(error, context: "Decoding \(T.self)")
            throw APIClientError.decodingError(error.localizedDescription)
        }
    }
}

/// Empty response type for endpoints that don't return data
public struct EmptyResponse: Codable, Equatable {
    public init() {}
}

/// Simple success response
public struct SuccessResponse: Codable, Equatable {
    public let sent: Bool?
    public let read: Bool?
    public let deleted: Bool?
    public let requested: Bool?

    public init(sent: Bool? = nil, read: Bool? = nil, deleted: Bool? = nil, requested: Bool? = nil) {
        self.sent = sent
        self.read = read
        self.deleted = deleted
        self.requested = requested
    }
}

/// Identity response for mail identity endpoint
public struct IdentityResponse: Codable, Equatable {
    public let identity: String

    public init(identity: String) {
        self.identity = identity
    }
}
