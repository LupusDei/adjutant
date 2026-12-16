import SwiftUI

private struct ShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

extension View {
    /// Offers to send or save a link or a file. Set `url` to open it.
    func shareSheet(for url: Binding<URL?>) -> some View {
        sheet(isPresented: Binding { url.wrappedValue != nil } set: { if !$0 { url.wrappedValue = nil } }) {
            if let url = url.wrappedValue {
                ShareSheet(url: url)
            }
        }
    }
}
