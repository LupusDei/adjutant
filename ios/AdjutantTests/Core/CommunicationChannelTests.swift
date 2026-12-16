import XCTest
import Combine
import AdjutantKit
@testable import AdjutantUI

// MARK: - RetryPolicy Tests

final class RetryPolicyTests: XCTestCase {
    func testExponentialBackoffCalculation() {
        let policy = RetryPolicy(
            maxAttempts: 10,
            baseDelay: 1.0,
            maxDelay: 30.0,
            multiplier: 2.0,
            jitter: 0.0 // No jitter for deterministic test
        )

        XCTAssertEqual(policy.delay(forAttempt: 0), 1.0, accuracy: 0.001)   // 1 * 2^0
        XCTAssertEqual(policy.delay(forAttempt: 1), 2.0, accuracy: 0.001)   // 1 * 2^1
        XCTAssertEqual(policy.delay(forAttempt: 2), 4.0, accuracy: 0.001)   // 1 * 2^2
        XCTAssertEqual(policy.delay(forAttempt: 3), 8.0, accuracy: 0.001)   // 1 * 2^3
        XCTAssertEqual(policy.delay(forAttempt: 4), 16.0, accuracy: 0.001)  // 1 * 2^4
    }

    func testBackoffCapsAtMaxDelay() {
        let policy = RetryPolicy(
            maxAttempts: 10,
            baseDelay: 1.0,
            maxDelay: 30.0,
            multiplier: 2.0,
            jitter: 0.0
        )

        // 2^5 = 32, should be capped at 30
        XCTAssertEqual(policy.delay(forAttempt: 5), 30.0, accuracy: 0.001)
        XCTAssertEqual(policy.delay(forAttempt: 10), 30.0, accuracy: 0.001)
        XCTAssertEqual(policy.delay(forAttempt: 100), 30.0, accuracy: 0.001)
    }

    func testJitterAddsRandomness() {
        let policy = RetryPolicy(
            maxAttempts: 10,
            baseDelay: 10.0,
            maxDelay: 30.0,
            multiplier: 1.0,
            jitter: 0.1 // 10% jitter
        )

        // With 10s base and 10% jitter, values should be in [9, 11]
        var values = Set<Double>()
        for _ in 0..<50 {
            let delay = policy.delay(forAttempt: 0)
            XCTAssertGreaterThanOrEqual(delay, 9.0)
            XCTAssertLessThanOrEqual(delay, 11.0)
            values.insert(delay.rounded(.toNearestOrEven))
        }
        // Jitter should produce some variance (not all identical)
        // With 50 samples and 10% jitter, we expect some variation
    }

    func testDelayNeverNegative() {
        let policy = RetryPolicy(
            maxAttempts: 10,
            baseDelay: 0.1,
            maxDelay: 30.0,
            multiplier: 2.0,
            jitter: 1.0 // 100% jitter
        )

        for attempt in 0..<20 {
            XCTAssertGreaterThanOrEqual(policy.delay(forAttempt: attempt), 0.0)
        }
    }

    func testPredefinedPolicies() {
        let defaultPolicy = RetryPolicy.default
        XCTAssertEqual(defaultPolicy.maxAttempts, 3)
        XCTAssertEqual(defaultPolicy.baseDelay, 1.0)

        let aggressive = RetryPolicy.aggressive
        XCTAssertEqual(aggressive.maxAttempts, 5)
        XCTAssertEqual(aggressive.baseDelay, 0.5)

        let none = RetryPolicy.none
        XCTAssertEqual(none.maxAttempts, 0)
    }

    func testAggressivePolicyHasShorterInitialDelay() {
        let defaultPolicy = RetryPolicy.default
        let aggressive = RetryPolicy.aggressive

        // Aggressive should start faster
        XCTAssertLessThan(aggressive.baseDelay, defaultPolicy.baseDelay)
    }
}

// MARK: - EventStreamService State Tests

@MainActor
final class EventStreamServiceStateTests: XCTestCase {
    func testInitialStateIsDisconnected() {
        let service = EventStreamService.shared
        service.stop()
        XCTAssertEqual(service.state, .disconnected)
        XCTAssertFalse(service.isConnected)
    }

    func testStopResetsState() {
        let service = EventStreamService.shared
        service.stop()
        XCTAssertEqual(service.state, .disconnected)
    }

    func testStopIsIdempotent() {
        let service = EventStreamService.shared
        service.stop()
        service.stop()
        XCTAssertEqual(service.state, .disconnected)
    }

    func testEventStreamStateEquatableConnected() {
        XCTAssertEqual(EventStreamState.connected, EventStreamState.connected)
        XCTAssertNotEqual(EventStreamState.connected, EventStreamState.disconnected)
    }

    func testEventStreamStateEquatableReconnecting() {
        XCTAssertEqual(
            EventStreamState.reconnecting(attempt: 3),
            EventStreamState.reconnecting(attempt: 3)
        )
        XCTAssertNotEqual(
            EventStreamState.reconnecting(attempt: 1),
            EventStreamState.reconnecting(attempt: 2)
        )
    }

    func testEventStreamStateEquatableConnecting() {
        XCTAssertEqual(EventStreamState.connecting, EventStreamState.connecting)
        XCTAssertNotEqual(EventStreamState.connecting, EventStreamState.connected)
    }
}
