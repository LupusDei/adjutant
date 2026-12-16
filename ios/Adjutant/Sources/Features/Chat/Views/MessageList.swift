import AdjutantKit
import SwiftUI

/// The messages of a chat or a channel, the newest at the bottom.
struct MessageList<Bubble: View, EmptyChat: View>: View {
    @Environment(\.crtTheme) private var theme
    @StateObject private var keyboard = KeyboardObserver()
    @State private var height: CGFloat = 0
    /// The message that was on top when older ones were asked for.
    @State private var topMessage: String?
    /// New messages only move the list while this is true, so that it stays put for someone who
    /// is reading older ones. Only scrolling changes it, see `StaysAtTheEnd`.
    @State private var isAtEnd = true
    /// While the list moves itself to its end, the way there isn't the reader scrolling away.
    @State private var movesToEnd = 0

    let messages: [PersistentMessage]
    /// Whether the server has said what there is.
    let hasLoaded: Bool
    let isLoading: Bool
    let hasOlder: Bool
    let isLoadingOlder: Bool
    let loadOlder: () async -> Void
    let refresh: () async -> Void
    @ViewBuilder let bubble: (PersistentMessage, MessageGrouping.GroupFlags) -> Bubble
    @ViewBuilder let emptyChat: EmptyChat

    var body: some View {
        let groups = MessageGrouping.computeGroups(for: messages)
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: CRTTheme.Spacing.sm) {
                    if hasOlder { olderMessages }

                    ForEach(messages) { message in
                        bubble(message, groups[message.id] ?? .alone)
                            .id(message.id)
                    }

                    if messages.isEmpty {
                        if hasLoaded {
                            emptyChat
                        } else if isLoading {
                            LoadingIndicator(size: .medium).padding()
                        }
                    }

                    Color.clear
                        .frame(height: 1)
                        .id("bottom")
                }
                .padding(.vertical, CRTTheme.Spacing.sm)
            }
            .modifier(StaysAtTheEnd(isAtEnd: $isAtEnd, isMoving: movesToEnd > 0) { scrollToBottom(proxy) })
            .scrollDismissesKeyboard(.interactively)
            .pullToRefresh { await refresh() }
            .overlay(alignment: .bottomTrailing) {
                if keyboard.isVisible { hideKeyboardButton }
            }
            // Whoever sends something wants to see it, also after reading older messages.
            .onChange(of: messages.last?.id) {
                guard let last = messages.last else { return }
                if isAtEnd || last.deliveryStatus == .sending || last.isFromUser {
                    scrollToBottom(proxy)
                }
            }
            // Older messages go in front of it. Whoever is reading there stays there.
            .onChange(of: messages.first?.id) {
                if let topMessage { proxy.scrollTo(topMessage, anchor: .top) }
                topMessage = nil
            }
            // The keyboard, a longer draft or a banner take room away from the list, at its end.
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { newHeight in
                if newHeight < height, isAtEnd { scrollToBottom(proxy) }
                height = newHeight
            }
        }
    }

    private var olderMessages: some View {
        Button(action: showOlder) {
            HStack(spacing: CRTTheme.Spacing.xs) {
                if isLoadingOlder {
                    LoadingIndicator(size: .small)
                } else {
                    Image(systemName: "arrow.up").font(.system(size: 12))
                }
                CRTText(
                    isLoadingOlder ? "LOADING..." : "LOAD EARLIER MESSAGES",
                    style: .caption, glowIntensity: .subtle
                )
            }
            .foregroundColor(theme.dim)
            .frame(minHeight: 44)
        }
        .buttonStyle(.plain)
        .disabled(isLoadingOlder)
        .onAppear(perform: showOlder)
    }

    private func showOlder() {
        topMessage = messages.first?.id
        Task { await loadOlder() }
    }

    private var hideKeyboardButton: some View {
        Button(action: hideKeyboard) {
            Image(systemName: "keyboard.chevron.compact.down")
                .font(.system(size: 16))
                .foregroundColor(theme.primary)
                .frame(width: 40, height: 36)
                .background(theme.background.panel, in: Capsule())
                .overlay(Capsule().stroke(theme.primary.opacity(0.4), lineWidth: 1))
                .frame(minWidth: 56, minHeight: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Hide keyboard")
    }

    /// Twice, because in a long list the first time can stop short: the rows on the way only get
    /// their real height then.
    private func scrollToBottom(_ proxy: ScrollViewProxy) {
        isAtEnd = true
        movesToEnd += 1
        for delay in [0.05, 0.3] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                withAnimation(.easeOut(duration: 0.2)) {
                    proxy.scrollTo("bottom", anchor: .bottom)
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            movesToEnd -= 1
            isAtEnd = true
        }
    }
}

/// Starts a list at its end, and keeps it there while it grows. Earlier attempts with
/// `scrollTo("bottom")` after a delay sometimes failed in long chats (adj-150).
///
/// Whether the reader is at the end is decided here, by scrolling only. Rows that get their real
/// height, the keyboard or a new message change the sizes, not where the reader wants to be.
private struct StaysAtTheEnd: ViewModifier {
    @Binding var isAtEnd: Bool
    /// The list is on its way to the end by itself.
    let isMoving: Bool
    /// Rows that turned out shorter than expected can leave room below the newest message.
    let goToEnd: () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18, macOS 15, *) {
            // Not while someone reads older messages. It would end the way to the top, for example.
            content
                .defaultScrollAnchor(.bottom)
                .defaultScrollAnchor(isAtEnd ? .bottom : nil, for: .sizeChanges)
                .onScrollGeometryChange(for: ScrollGeometry.self, of: { $0 }) { old, new in
                    guard !isMoving else { return }
                    let end = new.contentSize.height + new.contentInsets.bottom - new.containerSize.height
                    let sizesChanged = old.contentSize != new.contentSize
                        || old.containerSize != new.containerSize
                        || old.contentInsets != new.contentInsets
                    if sizesChanged {
                        if isAtEnd, new.contentOffset.y > max(end, 0) + 2 { goToEnd() }
                        return
                    }
                    let atEnd = end - new.contentOffset.y < 40
                    if atEnd != isAtEnd { isAtEnd = atEnd }
                }
        } else {
            // Here new messages always bring the list to its end.
            content.defaultScrollAnchor(.bottom)
        }
    }
}
