import XCTest
@testable import AdjutantKit
@testable import AdjutantUI

/// The page of a project, with its Claude sessions.
@MainActor
final class SwarmProjectDetailViewModelTests: XCTestCase {
    /// `GET /api/sessions`, captured from the sandbox: four sessions in corner-shop, one of them ended.
    private static let sessionsJSON = """
    {"success":true,"data":[{"id":"sandbox-tassadar","agentId":"tassadar","projectId":"eef22e28","projectName":"corner-shop","cwd":"/tmp/sandbox/corner-shop","title":"Tidy the shelf labels","status":"ended","startedAt":"2026-12-16T16:11:35.978Z","lastActivityAt":"2026-12-16T16:11:36.004Z","endedAt":"2026-12-16T16:11:36.004Z","remoteUrl":null},{"id":"sandbox-zeratul","agentId":"zeratul","projectId":"eef22e28","projectName":"corner-shop","cwd":"/tmp/sandbox/corner-shop","title":"Check the stock of the oat milk","status":"working","startedAt":"2026-12-16T16:11:35.952Z","lastActivityAt":"2026-12-16T16:11:35.965Z","endedAt":null,"remoteUrl":"https://claude.ai/code/session_01RemoteAbc"},{"id":"sandbox-raynor","agentId":"raynor","projectId":"eef22e28","projectName":"corner-shop","cwd":"/tmp/sandbox/corner-shop","title":"Print the receipt after a card payment","status":"finished","startedAt":"2026-12-16T16:10:53.715Z","lastActivityAt":"2026-12-16T16:11:25.389Z","endedAt":null,"remoteUrl":null},{"id":"sandbox-nova","agentId":"nova","projectId":"eef22e28","projectName":"corner-shop","cwd":"/tmp/sandbox/corner-shop","title":"Correct the price of the oat milk","status":"waiting","startedAt":"2026-12-16T16:10:53.722Z","lastActivityAt":"2026-12-16T16:10:53.727Z","endedAt":null,"remoteUrl":null}],"timestamp":"2026-12-16T16:11:36.018Z"}
    """

    /// `GET /api/projects/eef22e28`, captured from the same sandbox.
    private static let projectJSON = """
    {"success":true,"data":{"id":"eef22e28","name":"corner-shop","path":"/tmp/sandbox/corner-shop","mode":"swarm","sessions":[],"createdAt":"2026-12-16T16:10:53.414Z","autoDevelop":false,"brandColorPrimary":null,"brandColorSecondary":null},"timestamp":"2026-12-16T16:11:06.537Z"}
    """

    override func tearDown() async throws {
        MockURLProtocol.mockHandler = nil
        try await super.tearDown()
    }

    func testShowsTheOpenSessionsOfTheProjectLatestFirst() async {
        let page = makePage(projectId: "eef22e28")

        await page.refresh()

        XCTAssertNil(page.errorMessage)
        XCTAssertEqual(page.sessions.map(\.agentId), ["zeratul", "raynor", "nova"])
    }

    func testShowsNoSessionsOfOtherProjects() async {
        let page = makePage(projectId: "0e578d15")

        await page.refresh()

        XCTAssertNil(page.errorMessage)
        XCTAssertEqual(page.sessions, [])
    }

    private func makePage(projectId: String) -> SwarmProjectDetailViewModel {
        MockURLProtocol.mockHandler = { request in
            let body = request.url!.lastPathComponent == "sessions" ? Self.sessionsJSON : Self.projectJSON
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
        let session = URLSessionConfiguration.ephemeral
        session.protocolClasses = [MockURLProtocol.self]
        return SwarmProjectDetailViewModel(
            project: Project(
                id: projectId, name: "corner-shop", path: "/tmp/sandbox/corner-shop", mode: "swarm",
                createdAt: "2026-12-16T16:10:53.414Z"
            ),
            apiClient: APIClient(
                configuration: APIClientConfiguration(
                    baseURL: URL(string: "http://test.local/api")!, retryPolicy: .none
                ),
                urlSessionConfiguration: session
            )
        )
    }
}
