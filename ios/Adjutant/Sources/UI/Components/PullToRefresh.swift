import SwiftUI

extension View {
    /// `refreshable` that always finishes. SwiftUI cancels its task as soon as the list changes,
    /// so whatever is loaded after the first answer would be missing.
    func pullToRefresh(_ refresh: @escaping @MainActor () async -> Void) -> some View {
        refreshable { await Task { await refresh() }.value }
    }
}
