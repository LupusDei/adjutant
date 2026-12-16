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

    /// The widget used to learn the address only when it changed, and was offline until then.
    func testLeavesAddressAndKeyForTheWidget() throws {
        let names = ["AppStateTests.app", "AppStateTests.widget"]
        let app = try XCTUnwrap(UserDefaults(suiteName: names[0]))
        let widget = try XCTUnwrap(UserDefaults(suiteName: names[1]))
        defer { names.forEach { UserDefaults.standard.removePersistentDomain(forName: $0) } }
        app.set("https://my-mac.tail1234.ts.net:8443/api", forKey: "apiBaseURL")
        widget.set("a key that is no longer used", forKey: "apiKey")

        AppState.shareConnection(from: app, with: widget)

        XCTAssertEqual(widget.string(forKey: "apiBaseURL"), "https://my-mac.tail1234.ts.net:8443/api")
        XCTAssertNil(widget.string(forKey: "apiKey"))
    }
}
