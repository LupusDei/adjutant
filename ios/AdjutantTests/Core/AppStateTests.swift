import XCTest
@testable import AdjutantKit
@testable import AdjutantUI

/// Changing the server must not need a relaunch.
@MainActor
final class AppStateTests: XCTestCase {

    private let appState = AppState.shared
    private var originalAddress: URL!
    private var originalKey: String?

    override func setUp() async throws {
        appState.completeInitialization()
        originalAddress = appState.apiBaseURL
        originalKey = appState.apiKey
    }

    override func tearDown() async throws {
        appState.apiBaseURL = originalAddress
        appState.apiKey = originalKey
    }

    func testANewAddressIsUsedAtOnce() async {
        let address = URL(string: "http://new-server.test/api")!

        appState.apiBaseURL = address

        let used = await appState.apiClient.configuration
        XCTAssertEqual(used.baseURL, address)
        XCTAssertEqual(used.apiKey, originalKey)
    }

    func testANewKeyIsUsedAtOnce() async {
        appState.apiKey = "key-for-the-new-server"

        let used = await appState.apiClient.configuration
        XCTAssertEqual(used.apiKey, "key-for-the-new-server")
        XCTAssertEqual(used.baseURL, originalAddress)
    }

    /// What choosing a saved server does.
    func testANewAddressAndKeyAreUsedTogether() async {
        let address = URL(string: "http://new-server.test/api")!

        appState.apiBaseURL = address
        appState.apiKey = "key-for-the-new-server"

        let used = await appState.apiClient.configuration
        XCTAssertEqual(used.baseURL, address)
        XCTAssertEqual(used.apiKey, "key-for-the-new-server")
    }
}
