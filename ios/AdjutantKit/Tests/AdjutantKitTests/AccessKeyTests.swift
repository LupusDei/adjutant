import XCTest
@testable import AdjutantKit

/// Through Tailscale, Adjutant wants an access key with everything the app asks for.
final class AccessKeyTests: XCTestCase {
    private let key = "adj_" + String(repeating: "7", count: 64)

    func testAddsTheKeyToARequest() {
        var request = URLRequest(url: URL(string: "https://my-mac.tail1234.ts.net:8443/avatar/prepare")!)

        AccessKey.authorize(&request, with: key)

        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer \(key)")
    }

    func testAddsNothingWithoutAKey() {
        var request = URLRequest(url: URL(string: "http://localhost:4200/api/status")!)

        AccessKey.authorize(&request, with: nil)
        AccessKey.authorize(&request, with: "  ")

        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
    }

    func testEveryRequestOfTheClientHasTheKey() async throws {
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        var seen: [String?] = []
        MockURLProtocol.mockHandler = { request in
            seen.append(request.value(forHTTPHeaderField: "Authorization"))
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(#"{"success":true,"data":{}}"#.utf8))
        }
        let client = APIClient(
            configuration: APIClientConfiguration(
                baseURL: URL(string: "https://my-mac.tail1234.ts.net:8443/api")!, apiKey: key, retryPolicy: .none
            ),
            urlSessionConfiguration: session
        )

        _ = await client.connectionProblem()
        _ = try? await client.fetchUploadData(id: "picture")

        XCTAssertEqual(seen, ["Bearer \(key)", "Bearer \(key)"])
    }

    /// Pages in a web view load their own files, which can't carry the header. The gate takes the
    /// same cookie that it gives a browser.
    func testCookieForPagesInAWebView() throws {
        let cookie = try XCTUnwrap(AccessKey.cookie(key, for: URL(string: "https://my-mac.tail1234.ts.net:8443/avatar")!))

        XCTAssertEqual(cookie.name, "adjutant_key")
        XCTAssertEqual(cookie.value, key)
        XCTAssertEqual(cookie.domain, "my-mac.tail1234.ts.net")
        XCTAssertEqual(cookie.path, "/")
        XCTAssertTrue(cookie.isSecure)
        XCTAssertTrue(cookie.isHTTPOnly)
    }

    func testNoCookieWithoutAKey() {
        XCTAssertNil(AccessKey.cookie(nil, for: URL(string: "https://my-mac.tail1234.ts.net:8443/avatar")!))
        XCTAssertNil(AccessKey.cookie("", for: URL(string: "https://my-mac.tail1234.ts.net:8443/avatar")!))
    }

    func testSaysWhatIsWrongAndWhereToEnterTheKey() {
        for message in [APIClientError.unauthorized.localizedDescription, ConnectionProblem.needsKey.message] {
            XCTAssertTrue(message.contains("access key is missing or wrong"), message)
            XCTAssertTrue(message.contains("Settings"), message)
        }
    }

    func testTheLogLeavesOutTheKey() {
        let logged = APILogger.loggable(["Authorization": "Bearer \(key)", "Cookie": "adjutant_key=\(key)", "Accept": "application/json"])

        XCTAssertFalse(logged.values.joined().contains(key))
        XCTAssertEqual(logged["Accept"], "application/json")
    }
}
