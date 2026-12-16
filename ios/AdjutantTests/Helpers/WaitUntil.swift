import XCTest

/// Waits for something that happens in the background. Fails the test if it doesn't.
@MainActor
func waitUntil(
    _ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line
) async {
    for _ in 0..<500 {
        if condition() { return }
        try? await Task.sleep(nanoseconds: 10_000_000)
    }
    XCTFail("It didn't happen in time", file: file, line: line)
}
