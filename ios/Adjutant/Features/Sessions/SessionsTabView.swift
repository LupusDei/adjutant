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
    @EnvironmentObject private var coordinator: AppCoordinator
    @State private var segment: Segment = .sessions
    /// What the sessions wait on.
    @ObservedObject var prompts: SessionPromptsViewModel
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
                SessionsView(prompts: prompts)
            case .agents:
                AgentListView(apiClient: AppState.shared.apiClient, onSelectMember: onSelectMember)
            }
        }
        .background(theme.background.screen)
        // A push or a link to a prompt shows the sessions, where it waits.
        .onChange(of: coordinator.pendingPromptId, initial: true) { _, id in
            if id != nil { segment = .sessions }
        }
    }
}
