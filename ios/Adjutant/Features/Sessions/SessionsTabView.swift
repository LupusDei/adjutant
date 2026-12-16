import AdjutantKit
import SwiftUI

/// The Sessions tab: the Claude sessions that report to Adjutant, and the agents they are.
struct SessionsTabView: View {
    enum Segment: String, CaseIterable, Identifiable {
        case sessions = "Sessions"
        case agents = "Agents"

        var id: String { rawValue }
    }

    @Environment(\.crtTheme) private var theme
    @State private var segment: Segment = .sessions
    let onSelectMember: (CrewMember) -> Void

    var body: some View {
        VStack(spacing: 0) {
            Picker("View", selection: $segment) {
                ForEach(Segment.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, CRTTheme.Spacing.md)
            .padding(.top, CRTTheme.Spacing.sm)
            .padding(.bottom, CRTTheme.Spacing.xs)

            switch segment {
            case .sessions:
                SessionsView()
            case .agents:
                AgentListView(apiClient: AppState.shared.apiClient, onSelectMember: onSelectMember)
            }
        }
        .background(theme.background.screen)
    }
}
