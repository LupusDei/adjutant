import SwiftUI
import AdjutantKit

/// SMS-style chat bubble for displaying messages.
struct ChatBubble: View {
    @Environment(\.crtTheme) private var theme

    let message: PersistentMessage
    let isOutgoing: Bool

    /// First message in a same-sender run — show the sender callsign header
    /// (incoming) and add extra top spacing to separate runs.
    var isFirstInGroup: Bool = true

    /// Last message in a same-sender run — show the timestamp / delivery status.
    var isLastInGroup: Bool = true

    /// Whether to attribute the operator's own (outgoing) bubbles with a sender
    /// label. DMs leave this false (only one "other" party, so the user's
    /// bubbles need no header); multi-party channels set it true so every turn
    /// is attributable. See `ChannelBubbleAttribution`.
    var showOutgoingSenderLabel: Bool = false

    /// Whether this message is currently playing audio
    var isPlaying: Bool = false

    /// Whether this message is currently synthesizing audio
    var isSynthesizing: Bool = false

    /// Callback when play button is tapped
    var onPlay: (() -> Void)?

    /// Callback when stop button is tapped
    var onStop: (() -> Void)?

    /// What to do with a message that couldn't be sent.
    var onRetry: () -> Void = {}
    var onDiscard: () -> Void = {}

    /// Authenticated client used to load image attachments (adj-203).
    private let apiClient = AppState.shared.apiClient

    /// Renderable image attachments on this message.
    private var imageAttachments: [MessageAttachment] {
        message.imageAttachments
    }

    /// Whether the text bubble should render. Hidden when the message is a
    /// screenshot-only message (empty body + ≥1 image).
    private var showsTextBubble: Bool {
        !message.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || imageAttachments.isEmpty
    }

    /// Bubble alignment based on message direction
    private var alignment: HorizontalAlignment {
        isOutgoing ? .trailing : .leading
    }

    /// Agent-specific color for Friendly theme, falls back to theme colors
    private var senderColor: Color {
        if let palette = theme.colorPalette, !isOutgoing {
            return palette.color(for: message.senderName)
        }
        return isOutgoing ? theme.primary : theme.dim
    }

    /// Bubble background color
    private var bubbleColor: Color {
        if isOutgoing {
            if theme.colorPalette != nil {
                return theme.colorPalette!.blue.opacity(0.12)
            }
            return theme.primary.opacity(0.2)
        } else {
            if theme.colorPalette != nil {
                return senderColor.opacity(0.08)
            }
            return theme.background.elevated
        }
    }

    /// Border color
    private var borderColor: Color {
        if isOutgoing {
            if theme.colorPalette != nil {
                return theme.colorPalette!.blue.opacity(0.4)
            }
            return theme.primary.opacity(0.6)
        } else {
            if theme.colorPalette != nil {
                return senderColor.opacity(0.4)
            }
            return theme.dim.opacity(0.6)
        }
    }

    var body: some View {
        HStack(spacing: 0) {
            if isOutgoing { Spacer(minLength: 40) }
            BubbleLayout(isOutgoing: isOutgoing) {
                content
                details
            }
            if !isOutgoing { Spacer(minLength: 40) }
        }
        .padding(.horizontal, CRTTheme.Spacing.sm)
        // Extra separation only between runs; within a run bubbles sit closer.
        .padding(.top, isFirstInGroup ? CRTTheme.Spacing.xs : 0)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(isOutgoing ? "You" : message.senderName): \(message.body)")
    }

    private var content: some View {
        VStack(alignment: alignment, spacing: CRTTheme.Spacing.xxs) {
            // Sender label on the first message of a same-sender run. DMs
            // attribute only incoming runs; channels (showOutgoingSenderLabel)
            // attribute the operator's own runs too, so multi-party turns are
            // always identifiable.
            if isFirstInGroup && (!isOutgoing || showOutgoingSenderLabel) {
                CRTText(message.senderName.uppercased(), style: .caption, glowIntensity: .subtle)
                    .foregroundColor(senderColor)
            }

            // Hidden for screenshot-only messages (empty body + ≥1 image attachment).
            if showsTextBubble { bubble }

            // Inline image attachments (adj-203) — thumbnails, tap for full screen.
            if !imageAttachments.isEmpty {
                MessageAttachmentsView(attachments: imageAttachments, apiClient: apiClient)
            }

            if message.deliveryStatus == .failed {
                notSent
            }
        }
    }

    private var bubble: some View {
        MarkdownTextView(message.body, fontSize: 14)
            .foregroundColor(theme.primary)
            .padding(.horizontal, CRTTheme.Spacing.sm)
            .padding(.vertical, CRTTheme.Spacing.xs)
            .background(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.lg)
                    .fill(bubbleColor)
            )
            .overlay(
                RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.lg)
                    .stroke(borderColor, lineWidth: 1)
            )
            .crtGlow(
                color: isOutgoing ? theme.primary : theme.dim,
                radius: 4,
                intensity: 0.2
            )
            .contextMenu {
                Button {
                    UIPasteboard.general.string = message.body
                } label: {
                    Label("Copy", systemImage: "doc.on.doc")
                }
            }
    }

    /// The time, and what else there is to say or do about the message.
    private var details: some View {
        HStack(spacing: CRTTheme.Spacing.xxs) {
            if message.deliveryStatus == .sending {
                Image(systemName: "clock")
                    .font(.system(size: 11))
                    .foregroundColor(theme.dim)
                    .accessibilityLabel("Sending")
            }
            if !isOutgoing, showsTextBubble, let onPlay, let onStop {
                playButton(onPlay: onPlay, onStop: onStop)
            }
            // Only the last message in a same-sender run shows the timestamp.
            if isLastInGroup, let date = message.date {
                Text(formatTimestamp(date))
                    .font(CRTTheme.Typography.font(size: 12))
                    .foregroundColor(theme.dim)
            }
        }
    }

    private func playButton(onPlay: @escaping () -> Void, onStop: @escaping () -> Void) -> some View {
        Button(action: isPlaying ? onStop : onPlay) {
            Group {
                if isSynthesizing {
                    ProgressView()
                        .progressViewStyle(CircularProgressViewStyle(tint: theme.dim))
                } else {
                    Image(systemName: isPlaying ? "stop.fill" : "speaker.wave.2.fill")
                        .font(.system(size: 14))
                        .foregroundColor(isPlaying ? CRTTheme.State.error : theme.dim)
                }
            }
            .frame(width: 32, height: 24)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isSynthesizing)
        .accessibilityLabel(isPlaying ? "Stop audio" : "Play audio")
    }

    private var notSent: some View {
        HStack(spacing: CRTTheme.Spacing.sm) {
            CRTText("NOT SENT", style: .caption, glowIntensity: .subtle, color: CRTTheme.State.error)
            notSentButton("TRY AGAIN", action: onRetry)
            notSentButton("DELETE", action: onDiscard)
        }
    }

    private func notSentButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            CRTText(title, style: .caption, glowIntensity: .medium)
                .padding(.horizontal, CRTTheme.Spacing.xs)
                .frame(minHeight: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // Shared date formatters (avoid per-call allocation — adj-6yp4.1)
    private static let timestampFormatterToday: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "h:mma"
        f.amSymbol = "am"
        f.pmSymbol = "pm"
        return f
    }()
    private static let timestampFormatterThisYear: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "M/d h:mma"
        f.amSymbol = "am"
        f.pmSymbol = "pm"
        return f
    }()
    private static let timestampFormatterOther: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "M/d/yy h:mma"
        f.amSymbol = "am"
        f.pmSymbol = "pm"
        return f
    }()

    /// Format the message timestamp for minimal display (e.g. "2/26 8:02pm")
    private func formatTimestamp(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return Self.timestampFormatterToday.string(from: date)
        } else if calendar.component(.year, from: date) == calendar.component(.year, from: Date()) {
            return Self.timestampFormatterThisYear.string(from: date)
        } else {
            return Self.timestampFormatterOther.string(from: date)
        }
    }
}

// MARK: - Layout

/// Puts the details of a message into the empty space next to it. A message that needs the whole
/// width gets them below instead, so that they don't squeeze its text.
private struct BubbleLayout: Layout {
    let isOutgoing: Bool
    private let gap: CGFloat = 4

    private func measure(_ proposal: ProposedViewSize, _ subviews: Subviews) -> (message: CGSize, details: CGSize, isBeside: Bool) {
        let message = subviews[0].sizeThatFits(proposal)
        let details = subviews[1].sizeThatFits(.unspecified)
        return (message, details, message.width + gap + details.width <= proposal.width ?? .infinity)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let (message, details, isBeside) = measure(proposal, subviews)
        return isBeside
            ? CGSize(width: message.width + gap + details.width, height: max(message.height, details.height))
            : CGSize(width: max(message.width, details.width), height: message.height + gap + details.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (message, details, isBeside) = measure(proposal, subviews)
        let messageY = isBeside ? bounds.maxY - message.height : bounds.minY
        subviews[0].place(
            at: CGPoint(x: isOutgoing ? bounds.maxX - message.width : bounds.minX, y: messageY),
            proposal: ProposedViewSize(message)
        )
        let nextToIt = isOutgoing ? bounds.maxX - message.width - gap - details.width : bounds.minX + message.width + gap
        let below = isOutgoing ? bounds.maxX - details.width : bounds.minX
        subviews[1].place(
            at: CGPoint(x: isBeside ? nextToIt : below, y: bounds.maxY - details.height),
            proposal: ProposedViewSize(details)
        )
    }
}

// MARK: - Preview

struct ChatBubble_Previews: PreviewProvider {
    static var previews: some View {
        let now = ISO8601DateFormatter().string(from: Date())

        let incomingMessage = PersistentMessage(
            id: "test-1",
            agentId: "system",
            recipient: "user",
            role: .agent,
            body: "Welcome to Adjutant. How can I help you today?",
            deliveryStatus: .delivered,
            createdAt: now,
            updatedAt: now
        )

        let outgoingMessage = PersistentMessage(
            id: "test-2",
            agentId: "user",
            recipient: "system",
            role: .user,
            body: "I need to check the status of my tasks.",
            deliveryStatus: .delivered,
            createdAt: now,
            updatedAt: now
        )

        let markdownMessage = PersistentMessage(
            id: "test-3",
            agentId: "zagara",
            recipient: "user",
            role: .agent,
            body: "**What changed:**\n- A long message uses the whole width\n- Format: `8:02pm` for today, `2/26 8:02pm` for this year\n\n> This was a *complex* task but it's **done** now.",
            deliveryStatus: .delivered,
            createdAt: now,
            updatedAt: now
        )

        VStack(spacing: 16) {
            ChatBubble(message: incomingMessage, isOutgoing: false)
            ChatBubble(message: outgoingMessage, isOutgoing: true)
            ChatBubble(message: markdownMessage, isOutgoing: false)
        }
        .padding()
        .background(CRTTheme.ColorTheme.pipboy.background.screen)
    }
}
