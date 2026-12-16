import AdjutantKit

/// What an agent's status looks like, the same on every screen.
extension CrewMemberStatus {
    /// A Claude session that waits for the user, to allow something or to answer, is `blocked`.
    var label: String {
        switch self {
        case .blocked: return "WAITING FOR YOU"
        default: return rawValue.uppercased()
        }
    }

    var badge: BadgeView.Style.StatusType {
        switch self {
        case .working: return .success
        case .idle: return .info
        case .blocked: return .warning
        case .stuck: return .error
        case .offline: return .offline
        }
    }
}
