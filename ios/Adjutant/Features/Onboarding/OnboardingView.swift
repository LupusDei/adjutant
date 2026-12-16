//
//  OnboardingView.swift
//  Adjutant
//
//  Asks for the address of the server when the app is started for the first time.
//

import SwiftUI
import AdjutantKit

@MainActor
public struct OnboardingView: View {
    @Environment(\.crtTheme) private var theme
    @ObservedObject private var appState = AppState.shared

    @State private var serverURL: String = ""
    @State private var isValidating = false
    @State private var errorMessage: String?
    @State private var showSuccess = false

    /// Callback when onboarding is complete
    var onComplete: () -> Void

    public init(onComplete: @escaping () -> Void) {
        self.onComplete = onComplete
    }

    public var body: some View {
        ZStack {
            // Background
            theme.background.screen
                .ignoresSafeArea()

            VStack(spacing: CRTTheme.Spacing.xl) {
                Spacer()

                // Header
                VStack(spacing: CRTTheme.Spacing.sm) {
                    Image(systemName: "antenna.radiowaves.left.and.right")
                        .font(.system(size: 60))
                        .foregroundColor(theme.primary)
                        .crtGlow(color: theme.primary, radius: 8, intensity: 0.6)

                    CRTText("ADJUTANT", style: .header)
                        .crtGlow(color: theme.primary, radius: 4, intensity: 0.4)

                    CRTText("SYSTEM CONFIGURATION", style: .caption, color: theme.dim)
                }

                // Instructions
                VStack(alignment: .leading, spacing: CRTTheme.Spacing.sm) {
                    CRTText("SERVER ADDRESS", style: .caption, color: theme.dim)

                    CRTText(
                        "The web app shows it in its settings, under Remote Access. This device needs Tailscale to reach it.",
                        style: .body,
                        color: theme.dim
                    )
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, CRTTheme.Spacing.lg)

                // URL Input
                VStack(spacing: CRTTheme.Spacing.md) {
                    HStack {
                        Image(systemName: "link")
                            .foregroundColor(theme.dim)

                        // Verbatim, because SwiftUI turns an address in any other text into a blue link.
                        TextField(
                            "Server address",
                            text: $serverURL,
                            prompt: Text(verbatim: "my-mac.tail1234.ts.net:8443").foregroundStyle(theme.textQuiet)
                        )
                            .textFieldStyle(.plain)
                            .font(.crt(CRTTypography.sizeBase))
                            .foregroundColor(theme.primary)
                            #if os(iOS)
                            .autocapitalization(.none)
                            .keyboardType(.URL)
                            .textContentType(.URL)
                            #endif
                            .autocorrectionDisabled()
                    }
                    .padding(CRTTheme.Spacing.md)
                    .background(
                        RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.md)
                            .fill(theme.background.panel)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.md)
                            .stroke(
                                errorMessage != nil ? CRTTheme.State.error : theme.dim,
                                lineWidth: 1
                            )
                    )

                    // Error message
                    if let error = errorMessage {
                        HStack {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundColor(CRTTheme.State.error)
                            CRTText(error, style: .caption, color: CRTTheme.State.error)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .padding(.horizontal, CRTTheme.Spacing.lg)

                // Connect button
                Button(action: connect) {
                    HStack(spacing: CRTTheme.Spacing.sm) {
                        if isValidating {
                            ProgressView()
                                .progressViewStyle(CircularProgressViewStyle(tint: .black))
                                .scaleEffect(0.8)
                        } else {
                            Image(systemName: "bolt.fill")
                        }

                        Text(isValidating ? "CONNECTING..." : "CONNECT")
                            .font(.crt(CRTTypography.sizeLG))
                            .tracking(CRTTypography.letterSpacingWider)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(CRTTheme.Spacing.md)
                    .background(
                        RoundedRectangle(cornerRadius: CRTTheme.CornerRadius.md)
                            .fill(theme.primary)
                    )
                    .foregroundColor(.black)
                }
                .disabled(serverURL.isEmpty || isValidating)
                .opacity(serverURL.isEmpty ? 0.5 : 1.0)
                .padding(.horizontal, CRTTheme.Spacing.lg)
                .crtGlow(color: theme.primary, radius: isValidating ? 8 : 4, intensity: isValidating ? 0.6 : 0.3)

                Spacer()

                // Footer
                CRTText("ADJUTANT SYSTEMS", style: .caption, color: theme.dim)
                    .padding(.bottom, CRTTheme.Spacing.lg)
            }
        }
        .overlay(
            // Success overlay
            Group {
                if showSuccess {
                    successOverlay
                }
            }
        )
    }

    private var successOverlay: some View {
        ZStack {
            Color.black.opacity(0.8)
                .ignoresSafeArea()

            VStack(spacing: CRTTheme.Spacing.lg) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 80))
                    .foregroundColor(CRTTheme.State.success)
                    .crtGlow(color: CRTTheme.State.success, radius: 12, intensity: 0.8)

                CRTText("CONNECTION ESTABLISHED", style: .header, color: CRTTheme.State.success)

                CRTText("Initializing system...", style: .body, color: theme.dim)
            }
        }
        .transition(.opacity)
    }

    private func connect() {
        errorMessage = nil

        guard let url = URL(serverAddress: serverURL), let host = url.host else {
            errorMessage = "Enter an address like my-mac.tail1234.ts.net:8443"
            return
        }

        // The app takes such an address for one that hasn't been set up yet.
        if host.contains("localhost") || host.contains("127.0.0.1") {
            errorMessage = "localhost is this device itself. Enter the address of the computer with Adjutant."
            return
        }

        isValidating = true
        Task {
            let configuration = APIClientConfiguration(baseURL: url, defaultTimeout: 10, retryPolicy: .none)
            let problem = await APIClient(configuration: configuration).connectionProblem()
            // The place for the key is in the settings.
            if let problem, problem != .needsKey {
                errorMessage = problem.message
                isValidating = false
                return
            }

            appState.apiBaseURL = url
            withAnimation { showSuccess = true }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            onComplete()
        }
    }
}

#Preview("Onboarding") {
    OnboardingView {
        print("Onboarding complete!")
    }
    .preferredColorScheme(.dark)
}
