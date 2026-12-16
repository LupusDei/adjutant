import SwiftUI

/// Renders a markdown string as themed SwiftUI views.
///
/// Supports headers, code blocks, blockquotes, lists, horizontal rules,
/// and inline formatting (bold, italic, inline code, links).
/// Respects the current CRT theme for all styling.
struct MarkdownTextView: View {
    @Environment(\.crtTheme) private var theme

    private let blocks: [MarkdownBlock]
    private let fontSize: CGFloat

    init(_ markdown: String, fontSize: CGFloat = 14) {
        self.blocks = MarkdownParser.parse(markdown)
        self.fontSize = fontSize
    }

    var body: some View {
        // Single paragraph: render as inline Text for compact layout
        if blocks.count == 1, case .paragraph(let inlines) = blocks[0] {
            inlineText(inlines, size: fontSize)
        } else {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xs) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                    blockView(block)
                }
            }
            // Each part gets the height it needs. Sharing out a given one cuts off text.
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: - Block Views

    @ViewBuilder
    private func blockView(_ block: MarkdownBlock) -> some View {
        switch block {
        case .paragraph(let inlines):
            inlineText(inlines, size: fontSize)

        case .heading(let level, let inlines):
            let headingSize: CGFloat = {
                switch level {
                case 1: return fontSize + 6
                case 2: return fontSize + 4
                default: return fontSize + 2
                }
            }()
            inlineText(inlines, size: headingSize, weight: .bold)

        case .codeBlock(_, let code):
            // Sideways scrolling rather than broken lines, which would spoil what is lined up
            ScrollView(.horizontal, showsIndicators: false) {
                Text(code)
                    .font(.system(size: fontSize - 1, weight: .regular, design: .monospaced))
                    .foregroundColor(theme.bright)
                    .padding(CRTTheme.Spacing.xs)
            }
            .background(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.md)
                    .fill(theme.background.panel)
            )
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.md)
                    .stroke(theme.dim.opacity(0.3), lineWidth: 1)
            )

        case .blockquote(let innerBlocks):
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                ForEach(Array(innerBlocks.enumerated()), id: \.offset) { _, inner in
                    // Erased, because a quote can hold everything that a message can
                    AnyView(blockView(inner))
                }
            }
            .foregroundColor(theme.primary.opacity(0.75))
            .padding(.leading, CRTTheme.Spacing.sm)
            .overlay(alignment: .leading) {
                RoundedRectangle(cornerRadius: 1)
                    .fill(theme.dim.opacity(0.5))
                    .frame(width: 2)
            }

        case .unorderedList(let items):
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxxs) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .top, spacing: CRTTheme.Spacing.xxs) {
                        Text("\u{2022}")
                            .font(CRTTheme.Typography.font(size: fontSize, theme: theme))
                            .foregroundColor(theme.dim)
                        inlineText(item, size: fontSize)
                    }
                }
            }

        case .orderedList(let start, let items):
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxxs) {
                ForEach(Array(items.enumerated()), id: \.offset) { idx, item in
                    HStack(alignment: .top, spacing: CRTTheme.Spacing.xxs) {
                        Text("\(start + idx).")
                            .font(CRTTheme.Typography.font(size: fontSize, theme: theme))
                            .foregroundColor(theme.dim)
                            .frame(minWidth: 20, alignment: .trailing)
                        inlineText(item, size: fontSize)
                    }
                }
            }

        case .horizontalRule:
            Rectangle()
                .fill(theme.dim.opacity(0.4))
                .frame(height: 1)
                .padding(.vertical, CRTTheme.Spacing.xxxs)

        case .table(let headers, let alignments, let rows):
            tableView(headers: headers, alignments: alignments, rows: rows)

        case .taskList(let items):
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxxs) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .top, spacing: CRTTheme.Spacing.xxs) {
                        Text(item.checked ? "\u{25AA}" : "\u{25AB}")
                            .font(CRTTheme.Typography.font(size: fontSize, theme: theme))
                            .foregroundColor(item.checked ? theme.primary : theme.dim)
                        inlineText(item.text, size: fontSize)
                    }
                }
            }
        }
    }

    // MARK: - Table View

    /// Scrolls sideways when the columns don't fit next to each other.
    private func tableView(
        headers: [[MarkdownInline]],
        alignments: [TableAlignment],
        rows: [[[MarkdownInline]]]
    ) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .topLeading, horizontalSpacing: CRTTheme.Spacing.sm, verticalSpacing: CRTTheme.Spacing.xxs) {
                tableRow(headers, alignments: alignments, weight: .bold)
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    Rectangle()
                        .fill(theme.dim.opacity(index == 0 ? 0.8 : 0.3))
                        .frame(height: 1)
                        .gridCellUnsizedAxes(.horizontal)
                    tableRow(row, alignments: alignments)
                }
            }
        }
    }

    private func tableRow(
        _ cells: [[MarkdownInline]],
        alignments: [TableAlignment],
        weight: Font.Weight = .regular
    ) -> some View {
        GridRow {
            ForEach(Array(alignments.enumerated()), id: \.offset) { column, alignment in
                WrappingAt(width: 220) {
                    inlineText(column < cells.count ? cells[column] : [], size: fontSize, weight: weight)
                        .multilineTextAlignment(alignment.text)
                }
                .gridColumnAlignment(alignment.horizontal)
            }
        }
    }

    // MARK: - Inline Text

    private func inlineText(
        _ inlines: [MarkdownInline],
        size: CGFloat,
        weight: Font.Weight = .regular
    ) -> Text {
        Text(inlines.reduce(into: AttributedString()) { $0 += styled($1, size: size, weight: weight) })
    }

    private func styled(_ element: MarkdownInline, size: CGFloat, weight: Font.Weight) -> AttributedString {
        func text(_ string: String, _ weight: Font.Weight) -> AttributedString {
            var text = AttributedString(string)
            text.font = CRTTheme.Typography.font(size: size, weight: weight, theme: theme)
            return text
        }

        switch element {
        case .text(let string):
            return text(string, weight)

        case .bold(let string):
            return text(string, .bold)

        case .italic(let string):
            var italic = text(string, weight)
            italic.font = CRTTheme.Typography.font(size: size, weight: weight, theme: theme).italic()
            return italic

        case .boldItalic(let string):
            var italic = text(string, .bold)
            italic.font = CRTTheme.Typography.font(size: size, weight: .bold, theme: theme).italic()
            return italic

        case .code(let string):
            var code = AttributedString(string)
            code.font = .system(size: size, weight: .regular, design: .monospaced)
            code.foregroundColor = theme.bright
            return code

        case .link(let string, let address):
            var link = text(string, weight)
            // A path in a project leads nowhere on the phone
            if let url = URL(string: address), ["http", "https", "mailto"].contains(url.scheme) {
                link.link = url
                link.underlineStyle = .single
            }
            link.foregroundColor = theme.accent
            return link

        case .strikethrough(let string):
            var struck = text(string, weight)
            struck.strikethroughStyle = .single
            return struck
        }
    }
}

private extension TableAlignment {
    var horizontal: HorizontalAlignment {
        switch self {
        case .left: return .leading
        case .center: return .center
        case .right: return .trailing
        }
    }

    var text: TextAlignment {
        switch self {
        case .left: return .leading
        case .center: return .center
        case .right: return .trailing
        }
    }
}

/// Wraps text that is wider than this. `frame(maxWidth:)` doesn't do it where any width is possible,
/// as in a table that scrolls sideways.
private struct WrappingAt: Layout {
    let width: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let text = subviews.first else { return .zero }
        let natural = text.sizeThatFits(.unspecified)
        return natural.width <= width ? natural : text.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}

// MARK: - Preview

#Preview("Markdown Rendering") {
    ScrollView {
        VStack(alignment: .leading, spacing: 20) {
            // Agent-style message with formatting
            MarkdownTextView("""
            **What changed:**
            - Outgoing messages: timestamp appears to the **left** of the bubble
            - Incoming messages: timestamp appears to the **right**
            - Format: `8:02pm` for today, `2/26 8:02pm` for this year

            Font size 10, very dim opacity so they don't compete with message text.
            """)

            Divider()

            // Code block example
            MarkdownTextView("""
            Here's a code example:

            ```swift
            let greeting = "Hello, World!"
            print(greeting)
            ```

            That's all you need.
            """)

            Divider()

            // Table example
            MarkdownTextView("""
            ## Agent Status

            | Agent | Status | Tasks |
            |-------|:------:|------:|
            | amon | **active** | 3 |
            | staff-eng | active | 5 |
            | qa-eng | idle | 0 |
            """)

            Divider()

            // Task list example
            MarkdownTextView("""
            ### Sprint Tasks

            - [x] Parser implementation
            - [x] Renderer integration
            - [ ] Theme support
            - [ ] QA verification
            """)

            Divider()

            // Strikethrough and underscore emphasis
            MarkdownTextView("""
            This has ~~deleted text~~ and _italic_ and __bold__ variants.

            Also ___bold italic___ with underscores works.
            """)

            Divider()

            // Headers and lists
            MarkdownTextView("""
            ## Status Update

            ### Completed
            1. Parser implementation
            2. Renderer integration
            3. Theme support

            > This was a *complex* task but it's **done** now.

            ---

            ***Important:*** Rebuild in Xcode to see changes.
            """)
        }
        .foregroundColor(CRTTheme.ColorTheme.pipboy.primary)
        .padding()
    }
    .background(CRTTheme.ColorTheme.pipboy.background.screen)
}
