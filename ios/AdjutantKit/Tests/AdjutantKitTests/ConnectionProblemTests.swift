import XCTest
@testable import AdjutantKit

/// Before the app keeps an address, it has to know whether Adjutant is there.
final class ConnectionProblemTests: XCTestCase {
    private var client: APIClient!

    override func setUp() async throws {
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        client = APIClient(
            configuration: APIClientConfiguration(
                baseURL: URL(string: "https://my-mac.tail1234.ts.net:8443/api")!,
                retryPolicy: .none
            ),
            urlSessionConfiguration: session
        )
    }

    override func tearDown() async throws {
        MockURLProtocol.mockHandler = nil
    }

    func testNoProblemWhenAdjutantAnswers() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockResponse(json: [
            "success": true,
            "data": ["powerState": "running", "agents": []],
            "timestamp": "2026-12-16T00:43:58.153Z",
        ])

        let problem = await client.connectionProblem()

        XCTAssertNil(problem)
    }

    /// The same computer can have other web apps, and those answer every path with their own page.
    func testSaysSoWhenSomethingElseAnswers() async {
        MockURLProtocol.mockHandler = { request in
            let page = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (page, Data("<!DOCTYPE html><title>Photos</title>".utf8))
        }

        let problem = await client.connectionProblem()

        XCTAssertEqual(problem, .notAdjutant)
    }

    func testSaysSoWhenNobodyAnswers() async {
        for code in [URLError.Code.cannotConnectToHost, .timedOut] {
            MockURLProtocol.mockHandler = { _ in throw URLError(code) }

            guard case .noAnswer = await client.connectionProblem() else {
                return XCTFail("Expected that there is no answer after \(code)")
            }
        }
    }

    func testAsksForTheKeyWhenThereIsOne() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 401, code: "UNAUTHORIZED", message: "API key required"
        )

        let problem = await client.connectionProblem()

        XCTAssertEqual(problem, .needsKey)
    }

    func testPassesOnWhatAdjutantSays() async {
        MockURLProtocol.mockHandler = MockURLProtocol.mockError(
            statusCode: 403, code: "FORBIDDEN", message: "Without an API key, Adjutant only answers its own web app"
        )

        let problem = await client.connectionProblem()

        XCTAssertEqual(problem, .refused(reason: "Without an API key, Adjutant only answers its own web app"))
    }
}
