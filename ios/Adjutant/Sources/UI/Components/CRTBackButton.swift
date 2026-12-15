import SwiftUI

// MARK: - CRTBackButton

/// The back button of detail screens. The navigation bar draws the button around the arrow.
///
/// ## Example Usage
/// ```swift
/// .toolbar {
///     ToolbarItem(placement: .navigationBarLeading) {
///         CRTBackButton()
///     }
/// }
/// ```
public struct CRTBackButton: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss

    private let action: (() -> Void)?

    /// - Parameter action: What going back does here. If nil, dismisses the screen.
    public init(action: (() -> Void)? = nil) {
        self.action = action
    }

    public var body: some View {
        Button(action: performAction) {
            Image(systemName: "chevron.left")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(theme.accent)
        }
        .accessibilityLabel("Go back")
    }

    private func performAction() {
        #if canImport(UIKit)
        let impactFeedback = UIImpactFeedbackGenerator(style: .light)
        impactFeedback.impactOccurred()
        #endif

        if let action = action {
            action()
        } else {
            dismiss()
        }
    }
}

// MARK: - Swipe-Back Gesture Re-enabler

#if os(iOS)
/// Re-enables the interactive pop (swipe-back) gesture that gets disabled
/// when `.navigationBarBackButtonHidden(true)` is used with a custom back button.
private struct InteractivePopGestureEnabler: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> UIViewController {
        InteractivePopController()
    }
    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}

    private class InteractivePopController: UIViewController {
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            navigationController?.interactivePopGestureRecognizer?.isEnabled = true
            navigationController?.interactivePopGestureRecognizer?.delegate = nil
        }
    }
}
#endif

// MARK: - View Modifier for CRT Navigation Style

/// A view modifier that applies CRT styling to navigation bars.
public struct CRTNavigationStyle: ViewModifier {
    @Environment(\.crtTheme) private var theme

    public func body(content: Content) -> some View {
        content
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            .navigationBarBackButtonHidden(true)
            .background(InteractivePopGestureEnabler())
            #endif
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    CRTBackButton()
                }
            }
    }
}

extension View {
    /// Applies CRT styling to navigation, including a custom back button.
    public func crtNavigationStyle() -> some View {
        modifier(CRTNavigationStyle())
    }

    /// Re-enables swipe-back gesture when using `.navigationBarBackButtonHidden(true)`.
    public func enableSwipeBack() -> some View {
        #if os(iOS)
        self.background(InteractivePopGestureEnabler())
        #else
        self
        #endif
    }
}

// MARK: - Preview

#Preview("CRTBackButton") {
    NavigationStack {
        VStack {
            CRTText("Detail View", style: .header)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(CRTTheme.ColorTheme.pipboy.background.screen)
        .toolbar {
            ToolbarItem(placement: .navigationBarLeading) {
                CRTBackButton()
            }
            ToolbarItem(placement: .principal) {
                CRTText("TITLE", style: .subheader, glowIntensity: .subtle)
            }
        }
    }
}
