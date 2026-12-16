import XCTest
@testable import AdjutantUI

/// What agents write in their messages.
final class MarkdownParserTests: XCTestCase {
    private func inline(_ text: String) -> [MarkdownInline] { MarkdownParser.parseInline(text) }

    // MARK: - Emphasis

    func testEmphasis() {
        XCTAssertEqual(inline("a *b* **c** ***d*** ~~e~~"), [
            .text("a "), .italic("b"), .text(" "), .bold("c"), .text(" "), .boldItalic("d"), .text(" "),
            .strikethrough("e")
        ])
        XCTAssertEqual(inline("_b_ __c__ ___d___"), [
            .italic("b"), .text(" "), .bold("c"), .text(" "), .boldItalic("d")
        ])
    }

    /// Names in code are full of underscores.
    func testUnderscoresInsideAWordAreNoEmphasis() {
        for name in ["send_message and list_tasks", "__init__.py", "MAX_RETRY_COUNT", "a/_my_file_name.ts"] {
            XCTAssertEqual(inline(name), [.text(name)])
        }
        XCTAssertEqual(inline("(_really_)"), [.text("("), .italic("really"), .text(")")])
    }

    // MARK: - Code

    func testCode() {
        XCTAssertEqual(inline("run `npm test` now"), [.text("run "), .code("npm test"), .text(" now")])
        XCTAssertEqual(inline("`a_b_c`"), [.code("a_b_c")])
        XCTAssertEqual(inline("``a ` b``"), [.code("a ` b")])
    }

    func testABacktickOnItsOwnIsText() {
        XCTAssertEqual(inline("the ` key and **more**"), [.text("the ` key and "), .bold("more")])
    }

    // MARK: - Links

    func testLinks() {
        XCTAssertEqual(
            inline("see [the plan](https://example.com/p/1)."),
            [.text("see "), .link(text: "the plan", url: "https://example.com/p/1"), .text(".")]
        )
    }

    func testAnAddressInTheTextIsALink() {
        func link(_ url: String) -> MarkdownInline { .link(text: url, url: url) }

        XCTAssertEqual(
            inline("It is at https://example.com/a_b_c?x=1, look."),
            [.text("It is at "), link("https://example.com/a_b_c?x=1"), .text(", look.")]
        )
        XCTAssertEqual(
            inline("(http://localhost:4310/a/x)"),
            [.text("("), link("http://localhost:4310/a/x"), .text(")")]
        )
        XCTAssertEqual(
            inline("https://en.wikipedia.org/wiki/Swift_(bird)"),
            [link("https://en.wikipedia.org/wiki/Swift_(bird)")]
        )
        XCTAssertEqual(inline("**https://example.com**"), [link("https://example.com")])
        XCTAssertEqual(inline("https:// is missing"), [.text("https:// is missing")])
    }

    // MARK: - Blocks

    func testListsKeepTheirNumbers() {
        let blocks = MarkdownParser.parse("1. one\n   - detail\n2. two\n3. three")

        XCTAssertEqual(blocks, [
            .orderedList(start: 1, items: [[.text("one")]]),
            .unorderedList([[.text("detail")]]),
            .orderedList(start: 2, items: [[.text("two")], [.text("three")]])
        ])
    }

    func testAQuoteCanHoldAList() {
        XCTAssertEqual(
            MarkdownParser.parse("> Why:\n> - cheap\n> - fast"),
            [.blockquote([.paragraph([.text("Why:")]), .unorderedList([[.text("cheap")], [.text("fast")]])])]
        )
    }

    func testTable() {
        XCTAssertEqual(
            MarkdownParser.parse("| Agent | Tasks |\n|---|--:|\n| nova | 3 |"),
            [.table(
                headers: [[.text("Agent")], [.text("Tasks")]],
                alignments: [.left, .right],
                rows: [[[.text("nova")], [.text("3")]]]
            )]
        )
    }

    func testFormattingCanHaveOtherFormattingInIt() {
        XCTAssertEqual(
            MarkdownParser.parseInline("**`package.json` changed**, see **all *three* tests**"),
            [.code("package.json"), .bold(" changed"), .text(", see "),
             .bold("all "), .boldItalic("three"), .bold(" tests")]
        )
        XCTAssertEqual(
            MarkdownParser.parseInline("**It is on http://localhost:3333**"),
            [.bold("It is on "), .link(text: "http://localhost:3333", url: "http://localhost:3333")]
        )
        XCTAssertEqual(
            MarkdownParser.parseInline("~~`sc6f` is open~~ _and **done** now_"),
            [.code("sc6f"), .strikethrough(" is open"), .text(" "),
             .italic("and "), .boldItalic("done"), .italic(" now")]
        )
    }

    func testThePreviewOfALongTextHasNoFormatting() {
        let proposal = """
        ## Why

        Between 12 and 1 the **queue** reaches the `door`.

        - Some people leave
        - [Others](https://example.com) wait

        | Hour | Guests |
        |---|---|
        | 12 | 40 |
        """
        XCTAssertEqual(
            MarkdownParser.preview(of: proposal),
            "Between 12 and 1 the queue reaches the door.\nSome people leave\nOthers wait"
        )
        XCTAssertEqual(MarkdownParser.preview(of: "## Only a heading\n"), "Only a heading")
        XCTAssertEqual(MarkdownParser.preview(of: ""), "")
    }

    func testAnExcerptBeginsWhereTheWordIs() {
        let report = """
        # Load test

        All **42 tests** pass, and nothing had to be changed for that. It took the whole morning.

        | Database | Writes/s |
        |---|---|
        | `SQLite` | 1,900 |
        """

        XCTAssertEqual(
            MarkdownParser.excerpt(of: report, around: ["morning", "sqlite"]),
            "…for that. It took the whole morning.\nDatabase  Writes/s\nSQLite  1,900"
        )
        // Not worth it when the word is in sight anyway,
        XCTAssertTrue(MarkdownParser.excerpt(of: report, around: ["tests"]).hasPrefix("Load test\nAll 42 tests pass"))
        // and the server may have found it in a form that isn't in the text.
        XCTAssertTrue(MarkdownParser.excerpt(of: report, around: ["Postgres"]).hasPrefix("Load test"))
    }
}
