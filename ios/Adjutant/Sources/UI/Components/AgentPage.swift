import SwiftUI
import WebKit

/// Shows a page that an agent wrote. Such a page brings along everything it needs.
struct AgentPage: UIViewRepresentable {
    let html: String
    /// Artifacts may have scripts, proposals may not. The content security policy that the server
    /// puts into each page keeps a script from loading or sending anything.
    var runsScripts = false
    @Binding var isLoading: Bool
    @Binding var loadError: String?

    /// Agents often write only the inside of a page. This adds what makes it fit the phone and what
    /// keeps it from loading anything, and does no harm to a page that is complete.
    static func completed(_ html: String) -> String {
        """
        <!DOCTYPE html>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
        \(html)
        """
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        context.coordinator.makeWebView(runsScripts: runsScripts)
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        let coordinator = context.coordinator
        coordinator.onEnd = { error in
            isLoading = false
            loadError = error?.localizedDescription
        }
        guard coordinator.shownHTML != html else { return }
        coordinator.shownHTML = html

        // State must not change while the view is being updated
        DispatchQueue.main.async {
            isLoading = true
            loadError = nil
        }
        webView.loadHTMLString(html, baseURL: nil)
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        var shownHTML: String?
        var onEnd: (Error?) -> Void = { _ in }
        var openLink: (URL) -> Void = { UIApplication.shared.open($0) }

        func makeWebView(runsScripts: Bool) -> WKWebView {
            let configuration = WKWebViewConfiguration()
            configuration.defaultWebpagePreferences.allowsContentJavaScript = runsScripts

            let webView = WKWebView(frame: .zero, configuration: configuration)
            webView.navigationDelegate = self
            return webView
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            onEnd(nil)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            onEnd(error)
        }

        func webView(
            _ webView: WKWebView,
            didFailProvisionalNavigation navigation: WKNavigation!,
            withError error: Error
        ) {
            onEnd(error)
        }

        /// The page stays what it is. Links that are tapped open in the browser, and a script can't
        /// lead anywhere else.
        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
        ) {
            let url = navigationAction.request.url
            // The page itself, and links to a place in it
            if url?.scheme == "about" {
                decisionHandler(.allow)
                return
            }
            if let url, navigationAction.navigationType == .linkActivated,
               ["http", "https", "mailto"].contains(url.scheme) {
                openLink(url)
            }
            decisionHandler(.cancel)
        }
    }
}
