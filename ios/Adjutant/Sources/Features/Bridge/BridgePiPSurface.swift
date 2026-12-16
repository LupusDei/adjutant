import AVFoundation
import Foundation
import UIKit

// MARK: - Production PiP surface (adj-207.5)

/// The production `BridgePiPHandoffTarget`: composes the native LiveKit subscriber
/// (`NativeAvatarClient`), the sample-buffer renderer (`AvatarSampleBufferRenderer` →
/// `AVSampleBufferDisplayLayer`), and the system PiP controller (`BridgePiPController`)
/// into the one object the hand-off coordinator drives (adj-207.5.1 / .5.2).
///
/// It is the SECOND subscriber to the ONE avatar session — it renders the avatar video
/// into a PiP-capable layer. It NEVER closes the Bridge session or stops audio: the
/// Phase-A WKWebView surface + `BridgeAudioSession` own voice + mic throughout, so audio
/// is continuous across floating → background → PiP → foreground (the continuity
/// invariant is structural — this type has no session/audio handle).
///
/// The native subscriber is started lazily on the first hand-off and released when PiP
/// ends, so the (unconfirmed-cost) 2nd Runway subscriber only exists while actually in
/// PiP — never for the whole session.
@MainActor
@Observable
final class BridgePiPSurface: BridgePiPHandoffTarget {
    /// The hosting view whose backing layer is the `AVSampleBufferDisplayLayer` PiP
    /// controls. Mounted (typically off-screen / behind the WKWebView) by the host so
    /// the layer has a window — a requirement for `AVPictureInPictureController`.
    let hostView: AvatarSampleBufferUIView

    /// User-facing error when a PiP hand-off could NOT complete (native connect failed
    /// / timed out, or PiP never became possible). Drives the visible banner so the
    /// pop-out is NEVER a silent no-op (adj-207.5.3). `nil` while healthy / in PiP.
    private(set) var lastError: String?

    private let client: NativeAvatarClient
    private let renderer: AvatarSampleBufferRenderer
    private let pip: BridgePiPController
    private let sessionLiveProvider: () -> Bool
    /// SESSION-SWAP (adj-207.5.4): close the in-app WKWebView Bridge session BEFORE the
    /// native session starts, so only ONE Runway session is ever live (no double credit).
    /// The live session's backend-handler slot is held by the Adjutant tool loop, so the
    /// native client cannot join it — it must own a FRESH session instead.
    private let closeInAppSession: () -> Void
    /// Restore the in-app WKWebView Bridge (re-open a fresh session) when PiP ends.
    private let restoreWindow: () -> Void

    /// Overall hand-off watchdog: if PiP has not become ACTIVE within the deadline
    /// after a pop-out, surface a visible error (adj-207.5.3). Injected so the timeout
    /// path is unit-testable; `nil` disables it.
    private let handoffDeadline: BridgeConnectTimeout?

    /// True while a hand-off wants PiP up — used to start PiP the moment the native
    /// subscriber goes live (frames flowing), since the join is async.
    private var wantsPiP = false

    /// True once the first real frame has been enqueued to the layer (adj-207.5.8). PiP
    /// start is gated on this so AVKit never -1003s on an unrendered layer. Reset when the
    /// native surface is torn down (each swap builds a fresh renderer/session).
    private var didReceiveFirstFrame = false

    /// - Parameters:
    ///   - apiBaseURL: app API base; the native token is fetched from `{origin}/avatar/native-token`.
    ///   - sessionLive: whether the ONE Bridge session is currently live/backgrounded-live.
    ///   - restoreWindow: bring the in-app floating window back (called on PiP exit).
    convenience init(
        apiBaseURL: URL,
        sessionLive: @escaping () -> Bool,
        closeInAppSession: @escaping () -> Void,
        restoreWindow: @escaping () -> Void
    ) {
        let hostView = AvatarSampleBufferUIView()
        let display = SystemSampleBufferDisplay(layer: hostView.displayLayer)
        let renderer = AvatarSampleBufferRenderer(display: display)
        let tokenProvider = HTTPNativeAvatarTokenProvider(apiBaseURL: apiBaseURL, apiKey: AppState.shared.apiKey)
        let room = LiveKitNativeAvatarRoom()
        // 12s watchdog on the native join: if the avatar video never arrives, the
        // client fails VISIBLY instead of hanging (adj-207.5.3).
        let client = NativeAvatarClient(
            tokenProvider: tokenProvider,
            room: room,
            connectTimeout: RealBridgeConnectTimeout(seconds: 12)
        )
        let avkit: PictureInPictureControlling? = AVKitPiPController(displayLayer: hostView.displayLayer)
        let pip = BridgePiPController(controller: avkit)
        self.init(
            hostView: hostView,
            client: client,
            renderer: renderer,
            pip: pip,
            sessionLive: sessionLive,
            closeInAppSession: closeInAppSession,
            restoreWindow: restoreWindow,
            handoffDeadline: RealBridgeConnectTimeout(seconds: 15)
        )
    }

    /// Designated initializer — all collaborators injected (production convenience above,
    /// spies possible for integration tests).
    init(
        hostView: AvatarSampleBufferUIView,
        client: NativeAvatarClient,
        renderer: AvatarSampleBufferRenderer,
        pip: BridgePiPController,
        sessionLive: @escaping () -> Bool,
        closeInAppSession: @escaping () -> Void = {},
        restoreWindow: @escaping () -> Void,
        handoffDeadline: BridgeConnectTimeout? = nil
    ) {
        self.hostView = hostView
        self.client = client
        self.renderer = renderer
        self.pip = pip
        self.sessionLiveProvider = sessionLive
        self.closeInAppSession = closeInAppSession
        self.restoreWindow = restoreWindow
        self.handoffDeadline = handoffDeadline

        client.frameSink = renderer
        // adj-207.5.8: start PiP only after the FIRST real frame is enqueued (below), NOT
        // on track-subscription — AVKit -1003s if PiP starts before the layer renders.
        renderer.onFirstFrame = { [weak self] in self?.handleFirstFrame() }
        client.onStateChanged = { [weak self] state in
            guard let self else { return }
            switch state {
            case .live:
                // Video track subscribed — frames are about to flow. Do NOT start PiP
                // here; wait for the first ENQUEUED frame (handleFirstFrame) so the layer
                // is actually rendering when we call startPictureInPicture().
                break
            case .failed where self.wantsPiP:
                // Native connect failed — surface it, don't hang silently.
                self.failHandoff(reason: self.client.failureReason ?? "the native connection failed")
            default:
                break
            }
        }
        pip.onDidStart = { [weak self] in
            // PiP is up — success. Clear any pending error + the watchdog.
            self?.handoffDeadline?.cancel()
            self?.lastError = nil
        }
        pip.onDidStop = { [weak self] in self?.handlePiPStopped() }
        pip.onFailedToStart = { [weak self] error in
            // Log the FULL NSError (domain/code/userInfo) — this is where AVKit's
            // PGPegasusErrorDomain -1003 lands (adj-207.5.8).
            let ns = error as NSError
            bridgePiPLog.error("pip: startPictureInPicture FAILED domain=\(ns.domain, privacy: .public) code=\(ns.code, privacy: .public) userInfo=\(String(describing: ns.userInfo), privacy: .public)")
            self?.failHandoff(reason: "PiP wouldn't start (\(ns.domain) \(ns.code))")
        }
    }

    /// The first real avatar frame reached the display layer (adj-207.5.8). NOW it is safe
    /// to start system PiP — the layer is rendering, avoiding AVKit's -1003. Guarded so a
    /// hand-off that's no longer wanted (aborted/restored) doesn't start PiP.
    private func handleFirstFrame() {
        didReceiveFirstFrame = true
        guard wantsPiP, !pip.isPiPActive else { return }
        bridgePiPLog.info("handoff: first frame in — starting PiP")
        pip.start()
    }

    /// Dismiss the visible error (user tapped it away).
    func clearError() { lastError = nil }

    // MARK: BridgePiPHandoffTarget

    var isSessionLive: Bool { sessionLiveProvider() }
    var isPiPActive: Bool { pip.isPiPActive }
    var isPiPSupported: Bool { pip.isSupported }

    func enterPiP() {
        // Already in PiP, or a hand-off is already in flight → no-op (never a double
        // session-swap / double close).
        guard !pip.isPiPActive, !wantsPiP else { return }
        lastError = nil
        wantsPiP = true
        // Arm the overall watchdog: if PiP isn't ACTIVE by the deadline, fail visibly.
        handoffDeadline?.start { [weak self] in self?.handleHandoffTimeout() }
        bridgePiPLog.info("handoff: enterPiP requested (clientLive=\(self.client.isLive ? "yes" : "no", privacy: .public))")
        if client.isLive, didReceiveFirstFrame {
            // Already live AND frames already flowing — safe to start now.
            pip.start()
        } else if client.isLive {
            // Live but no frame enqueued yet — wait for handleFirstFrame().
            bridgePiPLog.info("handoff: live, awaiting first frame before PiP start")
        } else {
            // SESSION-SWAP (adj-207.5.4): close the WKWebView Bridge FIRST so only one
            // Runway session is ever live, THEN start a FRESH native session the client
            // owns (free backend-handler slot). PiP starts from onStateChanged when the
            // avatar video flows.
            bridgePiPLog.info("handoff: closing WKWebView session, starting fresh native session")
            closeInAppSession()
            Task { await client.start() }
        }
    }

    func exitPiP() {
        wantsPiP = false
        handoffDeadline?.cancel()
        pip.stop()
    }

    func restoreInAppWindow() {
        wantsPiP = false
        didReceiveFirstFrame = false
        renderer.resetFirstFrame()
        handoffDeadline?.cancel()
        restoreWindow()
        // Release the 2nd subscriber — the in-app surface is the WKWebView again.
        Task { await client.stop() }
    }

    /// Full teardown of the native side when the Bridge session CLOSES (adj-207.5):
    /// leave PiP (if active) and drop the native LiveKit subscriber. Idempotent — safe
    /// to call when nothing is active. The WKWebView surface + audio are torn down by
    /// the session itself, so this only cleans up the Phase-B additions.
    func teardown() {
        wantsPiP = false
        didReceiveFirstFrame = false
        renderer.resetFirstFrame()
        handoffDeadline?.cancel()
        pip.stop()
        Task { await client.stop() }
    }

    // MARK: Internal

    /// The OS left PiP (foreground restore or the user closed the PiP window). Bring the
    /// in-app window back and drop the native subscriber — audio/session are untouched.
    private func handlePiPStopped() {
        restoreInAppWindow()
    }

    /// The overall watchdog fired without PiP becoming active (adj-207.5.3).
    private func handleHandoffTimeout() {
        guard wantsPiP, !pip.isPiPActive else { return }
        // Best-known reason: a client failure, else "still connecting", else "no video".
        let reason = client.failureReason
            ?? (client.isLive ? "Picture in Picture didn't become available (no video frames)"
                              : "timed out connecting to the avatar")
        failHandoff(reason: reason)
    }

    /// Surface a visible hand-off failure and clean up the aborted attempt (stop the
    /// pending PiP + release the native subscriber). Never touches the session/audio.
    private func failHandoff(reason: String) {
        guard wantsPiP else { return }
        wantsPiP = false
        didReceiveFirstFrame = false
        renderer.resetFirstFrame()
        handoffDeadline?.cancel()
        pip.cancelPendingStart()
        lastError = "Couldn't start Picture in Picture — \(reason)"
        bridgePiPLog.error("handoff FAILED: \(reason, privacy: .public)")
        // The session-swap (adj-207.5.4) already CLOSED the WKWebView Bridge before the native
        // session started. A failed hand-off must therefore RESTORE the in-app window —
        // otherwise the Bridge is ORPHANED (web closed, native failed) with no visible surface,
        // and the error banner (rendered on the floating window) never shows. Restoring reopens
        // the one WKWebView session and makes the error visible so the Commander can retry
        // (adj-207.6.1). `session.open()` is single-instance-guarded, so a later OS did-stop that
        // also restores is a harmless no-op.
        restoreWindow()
        // Drop the 2nd subscriber; the WKWebView in-app surface is the avatar again.
        Task { await client.stop() }
    }
}
