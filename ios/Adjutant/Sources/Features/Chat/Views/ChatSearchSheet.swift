import AdjutantKit
import SwiftUI

/// Searches the open chat.
struct ChatSearchSheet: View {
    @Environment(\.crtTheme) private var theme
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var viewModel: ChatViewModel

    /// A long message is cut until you tap it.
    @State private var expanded = Set<String>()
    @FocusState private var isWriting: Bool

    private var words: [String] {
        viewModel.searchQuery.split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                CRTTextField("Search messages...", text: $viewModel.searchQuery, icon: "magnifyingglass")
                    .focused($isWriting)
                    .padding(CRTTheme.Spacing.md)
                    .onChange(of: viewModel.searchQuery) { viewModel.performSearch() }
                    .onAppear { isWriting = true }

                if viewModel.isSearching {
                    Spacer()
                    LoadingIndicator(size: .medium)
                    CRTText("SEARCHING...", style: .caption, glowIntensity: .subtle, color: theme.dim)
                        .padding(.top, CRTTheme.Spacing.sm)
                    Spacer()
                } else if let error = viewModel.searchError {
                    ErrorBanner(message: error, onRetry: { viewModel.performSearch() })
                        .padding(.horizontal)
                    Spacer()
                } else if let results = viewModel.searchResults {
                    if results.isEmpty {
                        hint(icon: "magnifyingglass", title: "NO RESULTS")
                    } else {
                        list(of: results)
                    }
                } else {
                    hint(
                        icon: "text.magnifyingglass",
                        title: "SEARCH MESSAGES",
                        text: "Finds words in your chat with \(viewModel.recipientDisplayName)"
                    )
                }
            }
            .background(theme.background.screen)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    CRTText("SEARCH", style: .subheader, glowIntensity: .subtle)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") {
                        viewModel.clearSearch()
                        dismiss()
                    }
                    .foregroundColor(theme.primary)
                }
            }
        }
    }

    private func hint(icon: String, title: String, text: String? = nil) -> some View {
        VStack(spacing: CRTTheme.Spacing.sm) {
            Image(systemName: icon)
                .font(.system(size: 36))
                .foregroundColor(theme.dim)
            CRTText(title, style: .subheader, glowIntensity: .subtle, color: theme.dim)
            if let text {
                CRTText(text, style: .caption, glowIntensity: .none, color: theme.dim.opacity(0.6))
                    .multilineTextAlignment(.center)
            }
        }
        .padding(CRTTheme.Spacing.md)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func list(of results: [PersistentMessage]) -> some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(results) { message in
                    row(for: message)
                    if message.id != results.last?.id {
                        Divider()
                            .background(theme.dim.opacity(0.3))
                    }
                }
            }
        }
        .scrollDismissesKeyboard(.immediately)
    }

    private func row(for message: PersistentMessage) -> some View {
        let isExpanded = expanded.contains(message.id)
        return Button {
            if isExpanded {
                expanded.remove(message.id)
            } else {
                expanded.insert(message.id)
            }
        } label: {
            VStack(alignment: .leading, spacing: CRTTheme.Spacing.xxs) {
                HStack {
                    CRTText(
                        message.isFromUser ? "YOU" : message.agentId.uppercased(),
                        style: .caption, glowIntensity: .subtle
                    )
                    Spacer()
                    if let date = message.date {
                        CRTText(
                            date.formatted(date: .abbreviated, time: .shortened),
                            style: .caption, glowIntensity: .none, color: theme.dim
                        )
                    }
                }
                if isExpanded {
                    MarkdownTextView(message.body, fontSize: 14)
                } else {
                    Text(MarkdownParser.excerpt(of: message.body, around: words))
                        .font(CRTTheme.Typography.font(size: 14, theme: theme))
                        .lineLimit(3)
                        .multilineTextAlignment(.leading)
                }
            }
            .foregroundStyle(theme.textPrimary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, CRTTheme.Spacing.md)
            .padding(.vertical, CRTTheme.Spacing.sm)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(isExpanded ? "Shows less" : "Shows the whole message")
    }
}
