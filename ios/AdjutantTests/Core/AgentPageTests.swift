import WebKit
import XCTest
@testable import AdjutantUI

/// Uses a real web view, because what it does with a page is the point.
@MainActor
final class AgentPageTests: XCTestCase {
    private let coordinator = AgentPage.Coordinator()
    private var openedLinks: [URL] = []

    override func setUp() async throws {
        openedLinks = []
        coordinator.openLink = { [weak self] in self?.openedLinks.append($0) }
    }

    func testScriptsRunOnlyWhereTheyAreAllowed() async throws {
        let html = """
        <p id="guests">0</p>
        <script>document.getElementById("guests").textContent = "40"</script>
        """
        let artifact = try await page(html, runsScripts: true)
        let proposal = try await page(html, runsScripts: false)

        let inTheArtifact = try await artifact.evaluateJavaScript("document.getElementById('guests').textContent") as? String
        let inTheProposal = try await proposal.evaluateJavaScript("document.getElementById('guests').textContent") as? String
        XCTAssertEqual(inTheArtifact, "40")
        XCTAssertEqual(inTheProposal, "0")
    }

    func testAScriptCanNotLeaveThePage() async throws {
        let webView = try await page("""
        <p id="text">Still here</p>
        <script>location.href = "https://example.com/?secret=1"</script>
        """, runsScripts: true)

        try await Task.sleep(nanoseconds: 500_000_000)

        let text = try await webView.evaluateJavaScript("document.getElementById('text').textContent") as? String
        XCTAssertEqual(text, "Still here")
        XCTAssertEqual(webView.url?.absoluteString, "about:blank")
        XCTAssertEqual(openedLinks, [])
    }

    func testALinkOpensInTheBrowser() async throws {
        let webView = try await page("""
        <a id="web" href="https://example.com/menu">Menu</a>
        <a id="app" href="shortcuts://run-shortcut?name=x">Other app</a>
        """, runsScripts: false)

        try await tap("web", in: webView)
        try await tap("app", in: webView)

        XCTAssertEqual(openedLinks.map(\.absoluteString), ["https://example.com/menu"])
        XCTAssertEqual(webView.url?.absoluteString, "about:blank")
    }

    func testALinkWithinThePageStaysInIt() async throws {
        let webView = try await page("""
        <a id="toc" href="#end">To the end</a>
        <div style="height: 3000px"></div>
        <h2 id="end">The end</h2>
        """, runsScripts: false)

        try await tap("toc", in: webView)

        let place = try await webView.evaluateJavaScript("location.hash") as? String
        XCTAssertEqual(place, "#end")
        XCTAssertEqual(openedLinks, [])
    }

    func testAPartOfAPageFitsThePhoneToo() async throws {
        let part = """
        <style>body { color: rgb(1, 2, 3) }</style>
        <table><tr><td id="cell">40 guests</td></tr></table>
        """
        let whole = """
        <!DOCTYPE html><html lang="de"><head><title>Menu</title>\(part)</head><body><p>Soup</p></body></html>
        """

        for html in [part, whole] {
            let webView = try await page(AgentPage.completed(html), runsScripts: false)

            let width = try await webView.evaluateJavaScript("window.innerWidth") as? Int
            XCTAssertEqual(width, 390)
            // Browsers treat a page without a doctype like one from the nineties: tables ignore the color
            let color = try await webView.evaluateJavaScript("getComputedStyle(document.getElementById('cell')).color") as? String
            XCTAssertEqual(color, "rgb(1, 2, 3)")
        }
    }

    private func page(_ html: String, runsScripts: Bool) async throws -> WKWebView {
        let webView = coordinator.makeWebView(runsScripts: runsScripts)
        webView.frame = CGRect(x: 0, y: 0, width: 390, height: 800)
        let loaded = expectation(description: "loaded")
        coordinator.onEnd = { error in
            XCTAssertNil(error)
            loaded.fulfill()
        }
        webView.loadHTMLString(html, baseURL: nil)
        await fulfillment(of: [loaded], timeout: 20)
        coordinator.onEnd = { _ in }
        return webView
    }

    private func tap(_ id: String, in webView: WKWebView) async throws {
        _ = try await webView.evaluateJavaScript("document.getElementById('\(id)').click(); true")
        try await Task.sleep(nanoseconds: 300_000_000)
    }
}
