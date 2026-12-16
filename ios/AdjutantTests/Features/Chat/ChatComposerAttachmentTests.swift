import XCTest
import AdjutantKit
@testable import AdjutantUI

/// The pictures that are waiting in the composer.
@MainActor
final class ChatComposerAttachmentTests: XCTestCase {
    private func png(_ marker: UInt8) -> PendingAttachment {
        PendingAttachment(
            data: Data([0x89, 0x50, 0x4E, 0x47, marker]),
            filename: "shot\(marker).png",
            mimeType: "image/png"
        )
    }

    func testAddAndRemoveAttachments() {
        let store = ComposerAttachments()
        XCTAssertTrue(store.isEmpty)

        let a = png(1)
        XCTAssertTrue(store.add(a))
        XCTAssertEqual(store.items.count, 1)
        XCTAssertFalse(store.isEmpty)

        store.remove(id: a.id)
        XCTAssertTrue(store.isEmpty)
    }

    func testEnforcesMaxOfFour() {
        let store = ComposerAttachments()
        XCTAssertTrue(store.add(png(1)))
        XCTAssertTrue(store.add(png(2)))
        XCTAssertTrue(store.add(png(3)))
        XCTAssertTrue(store.add(png(4)))
        XCTAssertFalse(store.canAddMore)
        // The 5th is rejected
        XCTAssertFalse(store.add(png(5)))
        XCTAssertEqual(store.items.count, 4)
    }

    func testClearRemovesAll() {
        let store = ComposerAttachments()
        _ = store.add(png(1))
        _ = store.add(png(2))
        store.clear()
        XCTAssertTrue(store.isEmpty)
    }
}
