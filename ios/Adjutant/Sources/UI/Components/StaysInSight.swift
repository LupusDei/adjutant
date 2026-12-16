import SwiftUI

extension View {
    /// Keeps all of this in sight while you write in it, also as it grows.
    ///
    /// By itself, a scrolling page only makes room for the line where you start. The lines that
    /// follow, and the button next to them, would be behind the keyboard.
    func staysInSight(whileWriting isWriting: Bool, in page: ScrollViewProxy) -> some View {
        modifier(StaysInSight(isWriting: isWriting, page: page))
    }
}

private struct StaysInSight: ViewModifier {
    let isWriting: Bool
    let page: ScrollViewProxy
    @Namespace private var id

    private let gapToTheKeyboard: CGFloat = 8

    private static let keyboardIsUp = NotificationCenter.default
        .publisher(for: UIResponder.keyboardDidShowNotification)

    func body(content: Content) -> some View {
        content
            .padding(.bottom, gapToTheKeyboard)
            .id(id)
            .padding(.bottom, -gapToTheKeyboard)
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { _ in show() }
            .onChange(of: isWriting) { show() }
            .onReceive(Self.keyboardIsUp) { _ in show() }
    }

    private func show() {
        guard isWriting else { return }
        withAnimation(.easeOut(duration: 0.2)) { page.scrollTo(id) }
    }
}
