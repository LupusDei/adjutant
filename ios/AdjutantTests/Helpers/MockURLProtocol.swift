import Foundation

/// Mock URL protocol for testing API requests without network
final class MockURLProtocol: URLProtocol {
    /// Handler type for mock responses
    typealias MockHandler = (URLRequest) throws -> (HTTPURLResponse, Data)

    /// The current mock handler
    static var mockHandler: MockHandler?

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        // A view model that polls can send a request after its test has ended and cleared the
        // handler. Only that request may fail: ending the process takes the next tests with it.
        guard let handler = MockURLProtocol.mockHandler else {
            client?.urlProtocol(self, didFailWithError: NSError(
                domain: "MockURLProtocol",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "MockURLProtocol.mockHandler is not set"]
            ))
            return
        }

        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

// MARK: - Test Helpers

extension MockURLProtocol {
    /// Create a mock response with JSON data
    static func mockResponse(
        statusCode: Int = 200,
        json: Any
    ) -> MockHandler {
        { request in
            let data = try JSONSerialization.data(withJSONObject: json)
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: statusCode,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, data)
        }
    }

    /// Create a mock success response with data
    static func mockSuccess<T: Encodable>(data: T) -> MockHandler {
        { request in
            let envelope: [String: Any] = [
                "success": true,
                "data": try JSONSerialization.jsonObject(with: JSONEncoder().encode(data)),
                "timestamp": ISO8601DateFormatter().string(from: Date())
            ]
            let responseData = try JSONSerialization.data(withJSONObject: envelope)
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, responseData)
        }
    }

    /// Create a mock error response
    static func mockError(
        statusCode: Int,
        code: String,
        message: String
    ) -> MockHandler {
        { request in
            let envelope: [String: Any] = [
                "success": false,
                "error": [
                    "code": code,
                    "message": message
                ],
                "timestamp": ISO8601DateFormatter().string(from: Date())
            ]
            let data = try JSONSerialization.data(withJSONObject: envelope)
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: statusCode,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (response, data)
        }
    }

    /// Create a mock network error
    static func mockNetworkError(_ error: URLError.Code) -> MockHandler {
        { _ in
            throw URLError(error)
        }
    }

    /// Read a request's body data, handling the `URLProtocol` quirk where the
    /// body is delivered via `httpBodyStream` (not `httpBody`). Returns nil for
    /// bodyless requests. Mirrors the AdjutantKit test helper so body-shape
    /// assertions (e.g. `memberKind == "agent"`) work in app-target tests too.
    static func getBodyData(from request: URLRequest) -> Data? {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        let bufferSize = 4096
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: bufferSize)
        defer { buffer.deallocate() }
        while stream.hasBytesAvailable {
            let read = stream.read(buffer, maxLength: bufferSize)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}
