//
//  EventStreamService.swift
//  Adjutant
//
//  SSE (Server-Sent Events) client for real-time event streaming.
//  Connects to GET /api/events. The server does not replay missed events, so
//  reload what you show whenever the stream connects again.
//

import Foundation
import Combine
import AdjutantKit

/// Connection state for the SSE stream
enum EventStreamState: Equatable {
    case disconnected
    case connecting
    case connected
    case reconnecting(attempt: Int)
}

/// Service that maintains a persistent SSE connection to the backend
/// and publishes parsed events for consumption by DataSyncService.
@MainActor
public final class EventStreamService: ObservableObject {
    // MARK: - Singleton

    static let shared = EventStreamService()

    // MARK: - Published Properties

    @Published private(set) var state: EventStreamState = .disconnected

    /// Whether the SSE stream is actively connected
    var isConnected: Bool { state == .connected }

    // MARK: - Event Publisher

    /// Publishes parsed SSE events for subscribers
    let eventSubject = PassthroughSubject<ServerSentEvent, Never>()

    // MARK: - Configuration

    private static let initialReconnectDelay: TimeInterval = 1.0
    private static let maxReconnectDelay: TimeInterval = 30.0
    private static let reconnectBackoffMultiplier: Double = 2.0

    // MARK: - Private Properties

    private var connectionTask: Task<Void, Never>?
    private var serverChange: AnyCancellable?
    private var reconnectAttempt = 0
    private var isStarted = false

    private init() {}

    // MARK: - Public API

    /// Start the SSE connection. Idempotent - safe to call multiple times.
    func start() {
        guard !isStarted else { return }
        isStarted = true
        connect()

        // A different server, or a different key for it: listen there instead.
        serverChange = AppState.shared.$apiBaseURL
            .combineLatest(AppState.shared.$apiKey)
            .removeDuplicates { $0 == $1 }
            .dropFirst()
            .sink { [weak self] _ in
                self?.reconnectAttempt = 0
                self?.connect()
            }
    }

    /// Stop the SSE connection and cancel reconnection.
    func stop() {
        isStarted = false
        serverChange = nil
        connectionTask?.cancel()
        connectionTask = nil
        state = .disconnected
        reconnectAttempt = 0
    }

    // MARK: - Connection

    private func connect() {
        connectionTask?.cancel()

        connectionTask = Task { [weak self] in
            guard let self else { return }

            if self.reconnectAttempt > 0 {
                self.state = .reconnecting(attempt: self.reconnectAttempt)
            } else {
                self.state = .connecting
            }

            do {
                try await self.runStream()
            } catch is CancellationError {
                // Normal cancellation, don't reconnect
                return
            } catch {
                print("[EventStreamService] Stream error: \(error.localizedDescription)")
            }

            // Reconnect if still started
            guard self.isStarted, !Task.isCancelled else { return }
            await self.scheduleReconnect()
        }
    }

    private func runStream() async throws {
        let appState = AppState.shared
        let baseURL = appState.apiBaseURL

        // Build the events URL: replace /api suffix with /api/events
        guard let eventsURL = URL(string: baseURL.absoluteString + "/events") else {
            print("[EventStreamService] Failed to build events URL from \(baseURL)")
            return
        }

        var request = URLRequest(url: eventsURL)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        request.setValue("1", forHTTPHeaderField: "ngrok-skip-browser-warning")
        request.timeoutInterval = 0 // No timeout for streaming

        // Auth
        if let apiKey = appState.apiKey, !apiKey.isEmpty {
            request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }

        let sessionConfig = URLSessionConfiguration.default
        sessionConfig.timeoutIntervalForRequest = 60
        sessionConfig.timeoutIntervalForResource = 0 // No resource timeout for SSE
        let session = URLSession(configuration: sessionConfig)

        let (bytes, response) = try await session.bytes(for: request)

        guard let httpResponse = response as? HTTPURLResponse,
              httpResponse.statusCode == 200 else {
            let status = (response as? HTTPURLResponse)?.statusCode ?? -1
            print("[EventStreamService] Unexpected status: \(status)")
            return
        }

        // Connected successfully
        state = .connected
        reconnectAttempt = 0
        print("[EventStreamService] Connected to \(eventsURL)")

        for try await event in ServerSentEvents(bytes) {
            eventSubject.send(event)
        }
    }

    // MARK: - Reconnection

    private func scheduleReconnect() async {
        reconnectAttempt += 1
        let delay = min(
            Self.initialReconnectDelay * pow(Self.reconnectBackoffMultiplier, Double(reconnectAttempt - 1)),
            Self.maxReconnectDelay
        )

        print("[EventStreamService] Reconnecting in \(delay)s (attempt \(reconnectAttempt))")
        state = .reconnecting(attempt: reconnectAttempt)

        do {
            try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
        } catch {
            return // Cancelled
        }

        guard isStarted, !Task.isCancelled else { return }
        connect()
    }
}
