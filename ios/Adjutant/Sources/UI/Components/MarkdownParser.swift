import Foundation

// MARK: - Markdown Model

/// Column alignment for table cells (GFM tables).
enum TableAlignment: Equatable {
    case left
    case center
    case right
}

/// An inline element within a markdown text block.
enum MarkdownInline: Equatable {
    case text(String)
    case bold(String)
    case italic(String)
    case boldItalic(String)
    case code(String)
    case link(text: String, url: String)
    case strikethrough(String)
}

/// A block-level markdown element.
enum MarkdownBlock: Equatable {
    case paragraph([MarkdownInline])
    case heading(level: Int, text: [MarkdownInline])
    case codeBlock(language: String?, code: String)
    case blockquote([MarkdownBlock])
    case unorderedList([[MarkdownInline]])
    case orderedList(start: Int, items: [[MarkdownInline]])
    case horizontalRule
    case table(headers: [[MarkdownInline]], alignments: [TableAlignment], rows: [[[MarkdownInline]]])
    case taskList(items: [(checked: Bool, text: [MarkdownInline])])
}

// Equatable conformance for taskList (tuples aren't automatically Equatable)
extension MarkdownBlock {
    static func == (lhs: MarkdownBlock, rhs: MarkdownBlock) -> Bool {
        switch (lhs, rhs) {
        case (.paragraph(let a), .paragraph(let b)):
            return a == b
        case (.heading(let la, let ta), .heading(let lb, let tb)):
            return la == lb && ta == tb
        case (.codeBlock(let la, let ca), .codeBlock(let lb, let cb)):
            return la == lb && ca == cb
        case (.blockquote(let a), .blockquote(let b)):
            return a == b
        case (.unorderedList(let a), .unorderedList(let b)):
            return a == b
        case (.orderedList(let startA, let a), .orderedList(let startB, let b)):
            return startA == startB && a == b
        case (.horizontalRule, .horizontalRule):
            return true
        case (.table(let ha, let aa, let ra), .table(let hb, let ab, let rb)):
            return ha == hb && aa == ab && ra == rb
        case (.taskList(let a), .taskList(let b)):
            guard a.count == b.count else { return false }
            return zip(a, b).allSatisfy { $0.checked == $1.checked && $0.text == $1.text }
        default:
            return false
        }
    }
}

// MARK: - Parser

/// Parses raw markdown strings into a structured block model.
/// Handles headers, code blocks, blockquotes, lists, horizontal rules,
/// and inline formatting (bold, italic, code, links).
enum MarkdownParser {

    /// Parse a markdown string into blocks.
    static func parse(_ input: String) -> [MarkdownBlock] {
        let lines = input.components(separatedBy: "\n")
        var blocks: [MarkdownBlock] = []
        var index = 0

        while index < lines.count {
            let line = lines[index]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            // Empty line - skip
            if trimmed.isEmpty {
                index += 1
                continue
            }

            // Fenced code block
            if trimmed.hasPrefix("```") {
                let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var codeLines: [String] = []
                index += 1
                while index < lines.count {
                    if lines[index].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                        index += 1
                        break
                    }
                    codeLines.append(lines[index])
                    index += 1
                }
                blocks.append(.codeBlock(
                    language: lang.isEmpty ? nil : lang,
                    code: codeLines.joined(separator: "\n")
                ))
                continue
            }

            // Heading
            if let match = parseHeading(trimmed) {
                blocks.append(.heading(level: match.level, text: parseInline(match.text)))
                index += 1
                continue
            }

            // Horizontal rule (must check before unordered list)
            if isHorizontalRule(trimmed) {
                blocks.append(.horizontalRule)
                index += 1
                continue
            }

            // Blockquote
            if trimmed.hasPrefix("> ") || trimmed == ">" {
                var quoteLines: [String] = []
                while index < lines.count {
                    let l = lines[index].trimmingCharacters(in: .whitespaces)
                    if l.hasPrefix("> ") {
                        quoteLines.append(String(l.dropFirst(2)))
                    } else if l == ">" {
                        quoteLines.append("")
                    } else {
                        break
                    }
                    index += 1
                }
                blocks.append(.blockquote(parse(quoteLines.joined(separator: "\n"))))
                continue
            }

            // Table: current line has |, next line is separator row
            if trimmed.contains("|") && index + 1 < lines.count {
                let nextTrimmed = lines[index + 1].trimmingCharacters(in: .whitespaces)
                if isTableSeparator(nextTrimmed) {
                    let headers = parseTableRow(trimmed)
                    let alignments = parseTableAlignments(nextTrimmed, columnCount: headers.count)
                    index += 2 // skip header + separator
                    var rows: [[[MarkdownInline]]] = []
                    while index < lines.count {
                        let rowLine = lines[index].trimmingCharacters(in: .whitespaces)
                        guard rowLine.contains("|") && !rowLine.isEmpty else { break }
                        // Stop if we hit another separator (nested tables not supported)
                        if isTableSeparator(rowLine) { break }
                        rows.append(parseTableRow(rowLine))
                        index += 1
                    }
                    blocks.append(.table(headers: headers, alignments: alignments, rows: rows))
                    continue
                }
            }

            // Task list: - [ ] or - [x] or - [X]
            if isTaskListItem(trimmed) {
                var items: [(checked: Bool, text: [MarkdownInline])] = []
                while index < lines.count {
                    let l = lines[index].trimmingCharacters(in: .whitespaces)
                    if isTaskListItem(l) {
                        let checked = l.hasPrefix("- [x]") || l.hasPrefix("- [X]")
                        // Strip "- [ ] " or "- [x] " prefix (6 chars)
                        let text = String(l.dropFirst(6))
                        items.append((checked: checked, text: parseInline(text)))
                    } else {
                        break
                    }
                    index += 1
                }
                blocks.append(.taskList(items: items))
                continue
            }

            // Unordered list
            if isUnorderedListItem(trimmed) {
                var items: [[MarkdownInline]] = []
                while index < lines.count {
                    let l = lines[index].trimmingCharacters(in: .whitespaces)
                    if isUnorderedListItem(l) {
                        items.append(parseInline(stripBullet(l)))
                    } else {
                        break
                    }
                    index += 1
                }
                blocks.append(.unorderedList(items))
                continue
            }

            // Ordered list
            if isOrderedListItem(trimmed) {
                var items: [[MarkdownInline]] = []
                while index < lines.count {
                    let l = lines[index].trimmingCharacters(in: .whitespaces)
                    if isOrderedListItem(l) {
                        items.append(parseInline(stripOrderedPrefix(l)))
                    } else {
                        break
                    }
                    index += 1
                }
                // Something between two items ends the list, and the next one goes on counting.
                blocks.append(.orderedList(start: Int(trimmed.prefix(while: \.isNumber)) ?? 1, items: items))
                continue
            }

            // Paragraph - collect consecutive non-block lines
            var paraLines: [String] = []
            while index < lines.count {
                let l = lines[index]
                let lt = l.trimmingCharacters(in: .whitespaces)
                if lt.isEmpty || lt.hasPrefix("```") || parseHeading(lt) != nil
                    || isHorizontalRule(lt) || lt.hasPrefix("> ") || lt == ">"
                    || isTaskListItem(lt) || isUnorderedListItem(lt) || isOrderedListItem(lt) {
                    break
                }
                // Break for table: current line has | and next line is separator
                if lt.contains("|") {
                    let nextIdx = index + 1
                    if nextIdx < lines.count {
                        let nextLt = lines[nextIdx].trimmingCharacters(in: .whitespaces)
                        if isTableSeparator(nextLt) { break }
                    }
                }
                paraLines.append(l)
                index += 1
            }
            if !paraLines.isEmpty {
                // Join with \n to preserve line breaks (GFM-style)
                blocks.append(.paragraph(parseInline(paraLines.joined(separator: "\n"))))
            }
        }

        return blocks
    }

    // MARK: - Without formatting

    /// The beginning of a text without its formatting, for a list. Headings are only in it when
    /// there is nothing else.
    static func preview(of input: String) -> String {
        // More than any list shows, so that a long text doesn't slow it down
        let blocks = parse(String(input.prefix(600)))
        let sentences = blocks.filter {
            switch $0 {
            case .heading, .codeBlock, .table: false
            default: true
            }
        }
        let headings = blocks.filter { if case .heading = $0 { true } else { false } }
        return (sentences.isEmpty ? headings : sentences).flatMap(plainLines).joined(separator: "\n")
    }

    /// A text without its formatting, from shortly before the first of these words on. In a list
    /// of what was found, the beginning of a long text wouldn't show why it is there.
    static func excerpt(of input: String, around words: [String]) -> String {
        let text = parse(input).flatMap(plainLines).joined(separator: "\n")
        let found = words.compactMap {
            text.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive])?.lowerBound
        }.min()
        guard let found, text.distance(from: text.startIndex, to: found) > 60 else { return text }
        let before = text[text.index(found, offsetBy: -30)..<found]
        let start = before.firstIndex(where: \.isWhitespace).map(text.index(after:)) ?? found
        return "…" + text[start...]
    }

    private static func plainLines(of block: MarkdownBlock) -> [String] {
        switch block {
        case .paragraph(let text), .heading(_, let text): return [plainText(text)]
        case .blockquote(let blocks): return blocks.flatMap(plainLines)
        case .unorderedList(let items), .orderedList(_, let items): return items.map(plainText)
        case .taskList(let items): return items.map { plainText($0.text) }
        case .codeBlock(_, let code): return [code]
        case .table(let headers, _, let rows):
            return ([headers] + rows).map { $0.map(plainText).joined(separator: "  ") }
        case .horizontalRule: return []
        }
    }

    private static func plainText(_ elements: [MarkdownInline]) -> String {
        elements.map { element in
            switch element {
            case .text(let text), .bold(let text), .italic(let text), .boldItalic(let text),
                 .code(let text), .strikethrough(let text), .link(let text, _):
                return text
            }
        }.joined()
    }

    // MARK: - Inline Parsing

    // Formatting can have other formatting in it, as in **`package.json` changed**. Code and links
    // keep their own look there.

    private static func bold(_ element: MarkdownInline) -> MarkdownInline {
        switch element {
        case .text(let text): .bold(text)
        case .italic(let text): .boldItalic(text)
        default: element
        }
    }

    private static func italic(_ element: MarkdownInline) -> MarkdownInline {
        switch element {
        case .text(let text): .italic(text)
        case .bold(let text): .boldItalic(text)
        default: element
        }
    }

    private static func struckThrough(_ element: MarkdownInline) -> MarkdownInline {
        if case .text(let text) = element { .strikethrough(text) } else { element }
    }

    /// Parse inline markdown elements from a string.
    static func parseInline(_ input: String) -> [MarkdownInline] {
        var elements: [MarkdownInline] = []
        var current = ""
        let chars = Array(input)
        var i = 0

        func flush() {
            if !current.isEmpty {
                elements.append(.text(current))
                current = ""
            }
        }

        while i < chars.count {
            // Inline code: `code` or ``code with a ` in it``
            if chars[i] == "`" {
                let fence = chars[i...].prefix(while: { $0 == "`" }).count
                if let end = endOfCode(chars, from: i + fence, fence: fence) {
                    flush()
                    elements.append(.code(String(chars[(i + fence)..<end])))
                    i = end + fence
                } else {
                    current.append(String(repeating: "`", count: fence))
                    i += fence
                }
                continue
            }

            // An address in the text
            if chars[i] == "h", !isWordCharacter(chars, at: i - 1), let end = endOfAddress(chars, from: i) {
                let address = String(chars[i..<end])
                flush()
                elements.append(.link(text: address, url: address))
                i = end
                continue
            }

            // Link: [text](url)
            if chars[i] == "[" {
                if let link = tryParseLink(chars, from: i) {
                    flush()
                    elements.append(.link(text: link.text, url: link.url))
                    i = link.end
                    continue
                }
            }

            // Strikethrough: ~~text~~
            if i + 1 < chars.count && chars[i] == "~" && chars[i + 1] == "~" {
                if let result = tryParseDelimited(chars, from: i, delimiter: "~", count: 2) {
                    flush()
                    elements += parseInline(result.content).map(struckThrough)
                    i = result.end
                    continue
                }
            }

            // Bold italic: ***text*** or ___text___
            if i + 2 < chars.count && chars[i] == "*" && chars[i + 1] == "*" && chars[i + 2] == "*" {
                if let result = tryParseDelimited(chars, from: i, delimiter: "*", count: 3) {
                    flush()
                    elements += parseInline(result.content).map { bold(italic($0)) }
                    i = result.end
                    continue
                }
            }
            if i + 2 < chars.count && chars[i] == "_" && chars[i + 1] == "_" && chars[i + 2] == "_" {
                if let result = tryParseDelimited(chars, from: i, delimiter: "_", count: 3) {
                    flush()
                    elements += parseInline(result.content).map { bold(italic($0)) }
                    i = result.end
                    continue
                }
            }

            // Bold: **text** or __text__
            if i + 1 < chars.count && chars[i] == "*" && chars[i + 1] == "*" {
                if let result = tryParseDelimited(chars, from: i, delimiter: "*", count: 2) {
                    flush()
                    elements += parseInline(result.content).map(bold)
                    i = result.end
                    continue
                }
            }
            if i + 1 < chars.count && chars[i] == "_" && chars[i + 1] == "_" {
                if let result = tryParseDelimited(chars, from: i, delimiter: "_", count: 2) {
                    flush()
                    elements += parseInline(result.content).map(bold)
                    i = result.end
                    continue
                }
            }

            // Italic: *text* or _text_
            if chars[i] == "*" {
                if let result = tryParseDelimited(chars, from: i, delimiter: "*", count: 1) {
                    flush()
                    elements += parseInline(result.content).map(italic)
                    i = result.end
                    continue
                }
            }
            if chars[i] == "_" {
                if let result = tryParseDelimited(chars, from: i, delimiter: "_", count: 1) {
                    flush()
                    elements += parseInline(result.content).map(italic)
                    i = result.end
                    continue
                }
            }

            current.append(chars[i])
            i += 1
        }

        flush()
        return elements
    }

    // MARK: - Inline Helpers

    private static func isWordCharacter(_ chars: [Character], at index: Int) -> Bool {
        chars.indices.contains(index) && (chars[index].isLetter || chars[index].isNumber)
    }

    /// Whether a word goes on here. The name of a file counts as one, so `__init__.py` keeps its underscores.
    private static func wordContinues(_ chars: [Character], at index: Int) -> Bool {
        guard chars.indices.contains(index) else { return false }
        return isWordCharacter(chars, at: index) || chars[index] == "_"
            || "./".contains(chars[index]) && isWordCharacter(chars, at: index + 1)
    }

    /// Where the closing backticks are. There must be as many as at the start.
    private static func endOfCode(_ chars: [Character], from start: Int, fence: Int) -> Int? {
        var i = start
        while i < chars.count {
            let run = chars[i...].prefix(while: { $0 == "`" }).count
            if run == fence { return i }
            i += max(run, 1)
        }
        return nil
    }

    private static func endOfAddress(_ chars: [Character], from start: Int) -> Int? {
        guard let scheme = ["https://", "http://"].first(where: { chars[start...].starts(with: $0) }) else { return nil }
        var end = chars[start...].firstIndex { $0.isWhitespace || "<>\"`|*".contains($0) } ?? chars.count
        // The end of the sentence, or a bracket around the address, isn't part of it.
        while end > start, ".,;:!?'_)]".contains(chars[end - 1]) {
            if chars[end - 1] == ")", chars[start..<end].filter({ $0 == "(" }).count
                >= chars[start..<end].filter({ $0 == ")" }).count { break }
            end -= 1
        }
        return end > start + scheme.count ? end : nil
    }

    private static func tryParseLink(
        _ chars: [Character], from start: Int
    ) -> (text: String, url: String, end: Int)? {
        var i = start + 1 // skip [
        var text = ""
        while i < chars.count && chars[i] != "]" {
            if chars[i] == "\n" { return nil }
            text.append(chars[i])
            i += 1
        }
        guard i < chars.count else { return nil }
        i += 1 // skip ]
        guard i < chars.count && chars[i] == "(" else { return nil }
        i += 1 // skip (
        var url = ""
        while i < chars.count && chars[i] != ")" {
            if chars[i] == "\n" { return nil }
            url.append(chars[i])
            i += 1
        }
        guard i < chars.count else { return nil }
        i += 1 // skip )
        guard !text.isEmpty else { return nil }
        return (text, url, i)
    }

    private static func tryParseDelimited(
        _ chars: [Character], from start: Int, delimiter: Character = "*", count: Int
    ) -> (content: String, end: Int)? {
        let afterOpen = start + count
        guard afterOpen < chars.count else { return nil }

        // Opening delimiter must not be followed by whitespace
        guard !chars[afterOpen].isWhitespace else { return nil }

        // An underscore inside a word belongs to the word
        guard delimiter != "_" || !isWordCharacter(chars, at: start - 1) && chars[afterOpen] != "_" else { return nil }

        var i = afterOpen
        var content = ""

        while i <= chars.count - count {
            // Check for closing delimiter
            var match = true
            for j in 0..<count {
                if chars[i + j] != delimiter {
                    match = false
                    break
                }
            }

            if match && delimiter == "_" && wordContinues(chars, at: i + count) { match = false }

            if match && !content.isEmpty {
                // Closing delimiter must not be preceded by whitespace
                guard let last = content.last, !last.isWhitespace else {
                    content.append(chars[i])
                    i += 1
                    continue
                }
                return (content, i + count)
            }

            // Don't cross newlines for inline formatting
            if chars[i] == "\n" { return nil }

            content.append(chars[i])
            i += 1
        }

        return nil
    }

    // MARK: - Block Helpers

    private static func parseHeading(_ line: String) -> (level: Int, text: String)? {
        guard line.hasPrefix("#") else { return nil }
        var level = 0
        for ch in line {
            if ch == "#" { level += 1 }
            else { break }
        }
        guard level >= 1 && level <= 6 else { return nil }
        let rest = line.dropFirst(level)
        guard rest.first == " " else { return nil }
        return (level, String(rest.dropFirst()))
    }

    private static func isHorizontalRule(_ line: String) -> Bool {
        let stripped = line.filter { !$0.isWhitespace }
        guard stripped.count >= 3, let ch = stripped.first else { return false }
        guard ch == "-" || ch == "*" || ch == "_" else { return false }
        return stripped.allSatisfy { $0 == ch }
    }

    private static func isUnorderedListItem(_ line: String) -> Bool {
        // Exclude task list items (- [ ], - [x], - [X]) from regular unordered lists
        if isTaskListItem(line) { return false }
        return line.hasPrefix("- ") || line.hasPrefix("* ")
    }

    private static func isOrderedListItem(_ line: String) -> Bool {
        guard let dotIndex = line.firstIndex(of: ".") else { return false }
        let prefix = line[line.startIndex..<dotIndex]
        guard !prefix.isEmpty && prefix.allSatisfy(\.isNumber) else { return false }
        let afterDot = line.index(after: dotIndex)
        return afterDot < line.endIndex && line[afterDot] == " "
    }

    private static func stripBullet(_ line: String) -> String {
        if line.hasPrefix("- ") || line.hasPrefix("* ") {
            return String(line.dropFirst(2))
        }
        return line
    }

    private static func stripOrderedPrefix(_ line: String) -> String {
        guard let dotIndex = line.firstIndex(of: ".") else { return line }
        let afterDot = line.index(after: dotIndex)
        guard afterDot < line.endIndex && line[afterDot] == " " else { return line }
        return String(line[line.index(after: afterDot)...])
    }

    // MARK: - Task List Helpers

    private static func isTaskListItem(_ line: String) -> Bool {
        line.hasPrefix("- [ ] ") || line.hasPrefix("- [x] ") || line.hasPrefix("- [X] ")
    }

    // MARK: - Table Helpers

    /// Checks if a line is a GFM table separator (e.g. `|---|:---:|---:|`)
    private static func isTableSeparator(_ line: String) -> Bool {
        let stripped = line.trimmingCharacters(in: .whitespaces)
        guard stripped.contains("|") && stripped.contains("-") else { return false }
        // Split by | and check each cell is a valid separator cell
        let cells = splitTableCells(stripped)
        guard !cells.isEmpty else { return false }
        return cells.allSatisfy { cell in
            let c = cell.trimmingCharacters(in: .whitespaces)
            guard !c.isEmpty else { return true } // empty cells OK in separators
            // Valid separator cell: optional leading :, one or more -, optional trailing :
            let pattern = c.filter { $0 != ":" && $0 != "-" && $0 != " " }
            guard pattern.isEmpty else { return false }
            return c.contains("-")
        }
    }

    /// Parse column alignments from separator row.
    private static func parseTableAlignments(_ line: String, columnCount: Int) -> [TableAlignment] {
        let cells = splitTableCells(line)
        var alignments: [TableAlignment] = []
        for i in 0..<columnCount {
            if i < cells.count {
                let cell = cells[i].trimmingCharacters(in: .whitespaces)
                let hasLeadingColon = cell.hasPrefix(":")
                let hasTrailingColon = cell.hasSuffix(":")
                if hasLeadingColon && hasTrailingColon {
                    alignments.append(.center)
                } else if hasTrailingColon {
                    alignments.append(.right)
                } else {
                    alignments.append(.left)
                }
            } else {
                alignments.append(.left)
            }
        }
        return alignments
    }

    /// Parse a table row into cells, running parseInline on each cell.
    private static func parseTableRow(_ line: String) -> [[MarkdownInline]] {
        splitTableCells(line).map { cell in
            parseInline(cell.trimmingCharacters(in: .whitespaces))
        }
    }

    /// Split a table row by `|`, stripping leading/trailing empty segments.
    private static func splitTableCells(_ line: String) -> [String] {
        var cells = line.components(separatedBy: "|")
        // Remove leading empty cell (from leading |)
        if let first = cells.first, first.trimmingCharacters(in: .whitespaces).isEmpty {
            cells.removeFirst()
        }
        // Remove trailing empty cell (from trailing |)
        if let last = cells.last, last.trimmingCharacters(in: .whitespaces).isEmpty {
            cells.removeLast()
        }
        return cells
    }
}
