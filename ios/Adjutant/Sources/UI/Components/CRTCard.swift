import SwiftUI

// MARK: - CRTCard

/// A container view with CRT-style borders and glow effects.
///
/// `CRTCard` provides a panel-style container that can hold any content,
/// with an optional header.
///
/// ## Example Usage
/// ```swift
/// CRTCard {
///     VStack {
///         CRTText("Content here")
///     }
/// }
///
/// CRTCard(header: "MAIL") {
///     MailListView()
/// }
/// .crtCardStyle(.elevated)
/// ```
public struct CRTCard<Content: View>: View {
    @Environment(\.crtTheme) private var theme

    private let header: String?
    private let headerBadge: String?
    private let style: Style
    private let content: () -> Content

    /// Card visual styles
    public enum Style {
        case standard   // Basic bordered card
        case elevated   // Slightly raised with stronger glow
        case minimal    // Subtle borders, no glow

        var backgroundOpacity: Double {
            switch self {
            case .standard: return 0.4
            case .elevated: return 0.6
            case .minimal: return 0.2
            }
        }

        var borderOpacity: Double {
            switch self {
            case .standard: return 0.6
            case .elevated: return 0.8
            case .minimal: return 0.3
            }
        }

        var glowIntensity: Double {
            switch self {
            case .standard: return 0.2
            case .elevated: return 0.4
            case .minimal: return 0
            }
        }
    }

    /// Creates a CRT-styled card container.
    /// - Parameters:
    ///   - header: Optional header text displayed at the top
    ///   - headerBadge: Optional badge text displayed next to the header
    ///   - style: The visual style (default: `.standard`)
    ///   - content: The content to display inside the card
    public init(
        header: String? = nil,
        headerBadge: String? = nil,
        style: Style = .standard,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.header = header
        self.headerBadge = headerBadge
        self.style = style
        self.content = content
    }

    /// Corner radius adapts to theme: larger for non-CRT themes
    private var effectiveCornerRadius: CGFloat {
        theme.crtEffectsEnabled ? CRTTheme.CornerRadius.md : CRTTheme.CornerRadius.lg + 2
    }

    /// Border color and opacity adapt to theme
    private var effectiveBorderColor: Color {
        theme.crtEffectsEnabled
            ? theme.dim.opacity(style.borderOpacity)
            : theme.dim.opacity(0.25)
    }

    /// Background opacity: non-CRT themes use full opacity panels
    private var effectiveBackgroundOpacity: Double {
        theme.crtEffectsEnabled ? style.backgroundOpacity : 1.0
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let header = header {
                headerView(title: header, badge: headerBadge)
            }

            content()
                .padding(CRTTheme.Spacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(
            RoundedRectangle(cornerRadius: effectiveCornerRadius)
                .fill(theme.background.panel.opacity(effectiveBackgroundOpacity))
        )
        .overlay(
            RoundedRectangle(cornerRadius: effectiveCornerRadius)
                .stroke(effectiveBorderColor, lineWidth: 1)
        )
        .crtGlow(
            color: theme.accent,
            radius: 8,
            intensity: style.glowIntensity
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel(header ?? "Card")
    }

    /// Friendly theme: use palette color based on header title for variety
    private var headerAccentColor: Color {
        if let palette = theme.colorPalette, let header = header {
            return palette.color(for: header)
        }
        return theme.primary
    }

    @ViewBuilder
    private func headerView(title: String, badge: String?) -> some View {
        HStack {
            CRTText(title, style: .subheader, glowIntensity: .subtle)

            if let badge = badge {
                Spacer()
                CRTText(badge, style: .caption, glowIntensity: .subtle)
                    .foregroundColor(theme.dim)
            }
        }
        .padding(.horizontal, CRTTheme.Spacing.md)
        .padding(.vertical, CRTTheme.Spacing.sm)
        .background(headerAccentColor.opacity(0.1))
        .overlay(
            Rectangle()
                .frame(height: 1)
                .foregroundColor(headerAccentColor.opacity(0.3)),
            alignment: .bottom
        )
    }
}

// MARK: - Modifiers

extension CRTCard {
    /// Sets the card style
    public func crtCardStyle(_ style: Style) -> CRTCard {
        CRTCard(
            header: header,
            headerBadge: headerBadge,
            style: style,
            content: content
        )
    }
}

// MARK: - Preview

#Preview("CRTCard Styles") {
    ScrollView {
        VStack(spacing: 20) {
            CRTCard(header: "STANDARD CARD", headerBadge: "5 ITEMS") {
                VStack(alignment: .leading, spacing: 8) {
                    CRTText("This is standard card content")
                    CRTText("With multiple lines of text", style: .caption)
                }
            }

            CRTCard(header: "ELEVATED CARD", style: .elevated) {
                CRTText("Elevated style with stronger glow")
            }

            CRTCard(header: "MINIMAL CARD", style: .minimal) {
                CRTText("Minimal style with subtle borders")
            }

            CRTCard {
                CRTText("No header")
            }
        }
        .padding()
    }
    .background(CRTTheme.ColorTheme.pipboy.background.screen)
}

#Preview("CRTCard Themes") {
    ScrollView(.horizontal) {
        HStack(spacing: 12) {
            ForEach(CRTTheme.ColorTheme.allCases) { theme in
                CRTCard(header: theme.displayName) {
                    CRTText("Themed content", style: .body)
                }
                .frame(width: 160)
                .crtTheme(theme)
            }
        }
        .padding()
    }
    .background(CRTTheme.ColorTheme.pipboy.background.screen)
}
