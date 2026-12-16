import Foundation
import Combine
import AdjutantKit

/// ViewModel for the Settings view.
/// Manages theme selection, notifications, voice settings, and app preferences.
@MainActor
final class SettingsViewModel: BaseViewModel {
    // MARK: - Published Properties

    /// Currently selected theme
    @Published var selectedTheme: ThemeIdentifier

    /// Whether notifications are enabled
    @Published var notificationsEnabled: Bool {
        didSet {
            UserDefaults.standard.set(notificationsEnabled, forKey: "notificationsEnabled")
        }
    }

    /// Whether to pre-warm the Bridge avatar session on app foreground (adj-202.10).
    /// Off by default — it provisions a Runway session ahead of use (extra credits) to cut
    /// the LIVE load time from ~5s to ~2s. Key is shared with BridgePrewarmer.
    @Published var prewarmBridgeEnabled: Bool {
        didSet {
            UserDefaults.standard.set(prewarmBridgeEnabled, forKey: "prewarmBridgeEnabled")
        }
    }

    /// Selected voice for text-to-speech
    @Published var selectedVoice: VoiceOption {
        didSet {
            UserDefaults.standard.set(selectedVoice.rawValue, forKey: "selectedVoice")
        }
    }

    /// Voice volume (0.0 to 1.0)
    @Published var voiceVolume: Double {
        didSet {
            UserDefaults.standard.set(voiceVolume, forKey: "voiceVolume")
        }
    }

    /// Whether voice features are available
    @Published private(set) var isVoiceAvailable: Bool = false

    /// Communication priority level
    @Published var communicationPriority: CommunicationPriority {
        didSet {
            AppState.shared.communicationPriority = communicationPriority
        }
    }

    // MARK: - App Info

    /// App version string
    var appVersion: String {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "\(version) (\(build))"
    }

    // MARK: - Voice Options

    enum VoiceOption: String, CaseIterable, Identifiable {
        case system = "system"
        case male = "male"
        case female = "female"
        case robotic = "robotic"

        var id: String { rawValue }

        var displayName: String {
            switch self {
            case .system: return "SYSTEM DEFAULT"
            case .male: return "MALE"
            case .female: return "FEMALE"
            case .robotic: return "ROBOTIC"
            }
        }
    }

    // MARK: - Dependencies

    private let apiClient: APIClient

    // MARK: - Initialization

    init(apiClient: APIClient? = nil) {
        self.apiClient = apiClient ?? AppState.shared.apiClient

        // Load persisted values
        self.selectedTheme = AppState.shared.currentTheme
        self.notificationsEnabled = UserDefaults.standard.bool(forKey: "notificationsEnabled")
        self.prewarmBridgeEnabled = UserDefaults.standard.bool(forKey: "prewarmBridgeEnabled")

        let savedVolume = UserDefaults.standard.double(forKey: "voiceVolume")
        self.voiceVolume = savedVolume == 0 ? 0.8 : savedVolume // Default volume

        if let voiceRaw = UserDefaults.standard.string(forKey: "selectedVoice"),
           let voice = VoiceOption(rawValue: voiceRaw) {
            self.selectedVoice = voice
        } else {
            self.selectedVoice = .system
        }

        self.communicationPriority = AppState.shared.communicationPriority

        super.init()

        setupBindings()
    }

    // MARK: - Lifecycle

    override func onAppear() {
        super.onAppear()
        syncWithAppState()
    }

    override func refresh() async {
        // No-op: power/mode/project fetches removed
    }

    // MARK: - Theme

    /// Updates the selected theme
    func setTheme(_ theme: ThemeIdentifier) {
        selectedTheme = theme
        AppState.shared.currentTheme = theme
    }

    // MARK: - Private Methods

    private func setupBindings() {
        // Observe voice availability
        AppState.shared.$isVoiceAvailable
            .receive(on: DispatchQueue.main)
            .sink { [weak self] available in
                self?.isVoiceAvailable = available
            }
            .store(in: &cancellables)
    }

    private func syncWithAppState() {
        selectedTheme = AppState.shared.currentTheme
        isVoiceAvailable = AppState.shared.isVoiceAvailable
        communicationPriority = AppState.shared.communicationPriority
    }
}
