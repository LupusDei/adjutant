import XCTest
@testable import AdjutantKit

final class ServerAddressTests: XCTestCase {
    private func api(_ typed: String) -> String? {
        URL(serverAddress: typed)?.absoluteString
    }

    func testLeadsToTheAPI() {
        XCTAssertEqual(api("https://my-mac.tail1234.ts.net:8443"), "https://my-mac.tail1234.ts.net:8443/api")
        XCTAssertEqual(api("http://192.168.1.20:4200/"), "http://192.168.1.20:4200/api")
        XCTAssertEqual(api("https://my-mac.tail1234.ts.net:8443/api"), "https://my-mac.tail1234.ts.net:8443/api")
    }

    func testTakesHTTPSWhenNothingElseIsTyped() {
        XCTAssertEqual(api(" my-mac.tail1234.ts.net:8443\n"), "https://my-mac.tail1234.ts.net:8443/api")
    }

    func testDropsTheRestOfAnAddressCopiedFromABrowser() {
        XCTAssertEqual(
            api("https://my-mac.tail1234.ts.net:8443/#proposal/0f3a"), "https://my-mac.tail1234.ts.net:8443/api"
        )
    }

    func testFindsNoAddressWhereThereIsNone() {
        for typed in ["", "  ", "https://", "https:///api"] {
            XCTAssertNil(api(typed), "\"\(typed)\"")
        }
    }
}
