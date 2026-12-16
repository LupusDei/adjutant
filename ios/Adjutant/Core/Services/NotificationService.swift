//
//  NotificationService.swift
//  Adjutant
//
//  Created by Adjutant on 2026-01-26.
//

import Foundation
import UserNotifications
import AdjutantKit

/// Singleton service for managing local and push notifications.
///
/// Handles UNUserNotificationCenter permission requests, local notification scheduling,
/// notification categories/actions, and new mail detection.
@MainActor
public final class NotificationService: NSObject, ObservableObject {
    // MARK: - Singleton

    public static let shared = NotificationService()

    // MARK: - Published Properties

    /// Current authorization status for notifications
    @Published public private(set) var authorizationStatus: UNAuthorizationStatus = .notDetermined

    /// Whether notifications are fully authorized
    @Published public private(set) var isAuthorized: Bool = false

    /// Whether the user has explicitly denied notifications
    @Published public private(set) var isDenied: Bool = false

    /// Number of pending notifications
    @Published public private(set) var pendingNotificationCount: Int = 0

    // MARK: - Foreground Suppression State

    /// Whether the user is currently on the chat tab
    public var isViewingChat: Bool = false

    /// The agent ID the user is currently viewing in chat (nil if not viewing a chat)
    public var activeViewingAgentId: String?

    /// Pending agent ID from a notification tap that hasn't been consumed yet (for cold start deep linking)
    public var pendingDeepLinkAgentId: String?

    /// A session's prompt from a notification tap, for when the tap started the app.
    public var pendingDeepLinkPromptId: String?

    // MARK: - Notification Categories

    /// Category identifiers for different notification types
    public enum Category: String {
        case newMail = "NEW_MAIL"
        case chatMessage = "CHAT_MESSAGE"
        case agentMessage = "AGENT_MESSAGE"
        case taskUpdate = "TASK_UPDATE"
        case systemAlert = "SYSTEM_ALERT"
        case reminder = "REMINDER"
        /// A session asks permission for a tool: Allow and Deny on the notification itself.
        case sessionPrompt = "SESSION_PROMPT"
        /// A session asks a question, which needs the app to answer.
        case sessionQuestion = "SESSION_QUESTION"
    }

    /// Action identifiers for notification responses
    public enum Action: String {
        case view = "VIEW_ACTION"
        case dismiss = "DISMISS_ACTION"
        case reply = "REPLY_ACTION"
        case markRead = "MARK_READ_ACTION"
        case snooze = "SNOOZE_ACTION"
        case allowPrompt = "ALLOW_PROMPT_ACTION"
        case denyPrompt = "DENY_PROMPT_ACTION"
    }

    // MARK: - Private Properties

    private let notificationCenter = UNUserNotificationCenter.current()

    /// Whether deferred setup (category registration, auth refresh) has been performed
    private var isConfigured = false

    // MARK: - Initialization

    /// Lightweight init: only sets the delegate. Category registration and auth
    /// status refresh are deferred to `configure()` (called lazily on first use).
    private override init() {
        super.init()
        notificationCenter.delegate = self
    }

    /// Performs deferred setup: registers notification categories and refreshes
    /// authorization status. Called lazily before the first notification operation.
    /// Safe to call multiple times (only runs once).
    public func configure() {
        guard !isConfigured else { return }
        isConfigured = true
        registerCategories()
        Task {
            await refreshAuthorizationStatus()
        }
    }

    // MARK: - Authorization

    /// Requests notification authorization from the user.
    /// - Parameter options: The notification options to request (default: alert, badge, sound)
    /// - Returns: Whether authorization was granted
    @discardableResult
    public func requestAuthorization(
        options: UNAuthorizationOptions = [.alert, .badge, .sound]
    ) async -> Bool {
        configure() // Ensure categories are registered before first use
        do {
            let granted = try await notificationCenter.requestAuthorization(options: options)
            await refreshAuthorizationStatus()
            return granted
        } catch {
            print("[NotificationService] Authorization request failed: \(error.localizedDescription)")
            return false
        }
    }

    /// Refreshes the current authorization status from the system.
    public func refreshAuthorizationStatus() async {
        let settings = await notificationCenter.notificationSettings()
        authorizationStatus = settings.authorizationStatus
        isAuthorized = settings.authorizationStatus == .authorized
        isDenied = settings.authorizationStatus == .denied
    }

    // MARK: - Category Registration

    /// Registers notification categories with their associated actions.
    private func registerCategories() {
        // New Mail category with view and mark read actions
        let viewAction = UNNotificationAction(
            identifier: Action.view.rawValue,
            title: "View",
            options: [.foreground]
        )

        let markReadAction = UNNotificationAction(
            identifier: Action.markRead.rawValue,
            title: "Mark Read",
            options: []
        )

        let dismissAction = UNNotificationAction(
            identifier: Action.dismiss.rawValue,
            title: "Dismiss",
            options: [.destructive]
        )

        let snoozeAction = UNNotificationAction(
            identifier: Action.snooze.rawValue,
            title: "Snooze (15 min)",
            options: []
        )

        let newMailCategory = UNNotificationCategory(
            identifier: Category.newMail.rawValue,
            actions: [viewAction, markReadAction, dismissAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        let chatMessageCategory = UNNotificationCategory(
            identifier: Category.chatMessage.rawValue,
            actions: [viewAction, dismissAction],
            intentIdentifiers: [],
            options: []
        )

        let agentMessageCategory = UNNotificationCategory(
            identifier: Category.agentMessage.rawValue,
            actions: [viewAction, dismissAction],
            intentIdentifiers: [],
            options: []
        )

        let taskUpdateCategory = UNNotificationCategory(
            identifier: Category.taskUpdate.rawValue,
            actions: [viewAction, dismissAction],
            intentIdentifiers: [],
            options: []
        )

        let systemAlertCategory = UNNotificationCategory(
            identifier: Category.systemAlert.rawValue,
            actions: [viewAction, dismissAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        let reminderCategory = UNNotificationCategory(
            identifier: Category.reminder.rawValue,
            actions: [viewAction, snoozeAction, dismissAction],
            intentIdentifiers: [],
            options: []
        )

        // Allowing runs something on the Mac, so it needs the phone unlocked. So does Deny: nobody
        // but the owner should be able to stop a session's work from the lock screen.
        let allowPromptAction = UNNotificationAction(
            identifier: Action.allowPrompt.rawValue,
            title: "Allow",
            options: [.authenticationRequired]
        )
        let denyPromptAction = UNNotificationAction(
            identifier: Action.denyPrompt.rawValue,
            title: "Deny",
            options: [.authenticationRequired, .destructive]
        )
        let sessionPromptCategory = UNNotificationCategory(
            identifier: Category.sessionPrompt.rawValue,
            actions: [allowPromptAction, denyPromptAction],
            intentIdentifiers: [],
            options: []
        )
        let sessionQuestionCategory = UNNotificationCategory(
            identifier: Category.sessionQuestion.rawValue,
            actions: [],
            intentIdentifiers: [],
            options: []
        )

        notificationCenter.setNotificationCategories([
            newMailCategory,
            chatMessageCategory,
            agentMessageCategory,
            taskUpdateCategory,
            systemAlertCategory,
            reminderCategory,
            sessionPromptCategory,
            sessionQuestionCategory
        ])
    }

    // MARK: - Local Notification Scheduling

    /// Schedules a local notification.
    /// - Parameters:
    ///   - title: The notification title
    ///   - body: The notification body text
    ///   - category: The notification category
    ///   - userInfo: Additional data to include with the notification
    ///   - delay: Time interval before showing the notification (default: immediate)
    ///   - identifier: Unique identifier for the notification (auto-generated if nil)
    /// - Returns: The notification identifier
    @discardableResult
    public func scheduleNotification(
        title: String,
        body: String,
        category: Category,
        userInfo: [String: Any] = [:],
        delay: TimeInterval = 0,
        identifier: String? = nil
    ) async -> String {
        configure() // Ensure categories are registered before first use
        let id = identifier ?? UUID().uuidString

        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.categoryIdentifier = category.rawValue
        content.userInfo = userInfo

        let trigger: UNNotificationTrigger?
        if delay > 0 {
            trigger = UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
        } else {
            trigger = nil
        }

        let request = UNNotificationRequest(identifier: id, content: content, trigger: trigger)

        do {
            try await notificationCenter.add(request)
            await refreshPendingCount()
            print("[NotificationService] Scheduled notification: \(id)")
        } catch {
            print("[NotificationService] Failed to schedule notification: \(error.localizedDescription)")
        }

        return id
    }

    /// Schedules a new mail notification.
    /// - Parameters:
    ///   - from: The sender of the mail
    ///   - subject: The mail subject
    ///   - mailId: The unique mail identifier
    ///   - delay: Time interval before showing (default: immediate)
    /// - Returns: The notification identifier
    @discardableResult
    public func scheduleNewMailNotification(
        from sender: String,
        subject: String,
        mailId: String,
        delay: TimeInterval = 0
    ) async -> String {
        return await scheduleNotification(
            title: "New Mail from \(sender)",
            body: subject,
            category: .newMail,
            userInfo: ["mailId": mailId, "type": "mail"],
            delay: delay,
            identifier: "mail-\(mailId)"
        )
    }

    /// Schedules a chat message notification.
    /// - Parameters:
    ///   - agentId: The agent who sent the message
    ///   - body: The message body preview
    ///   - messageId: The unique message identifier
    /// - Returns: The notification identifier
    @discardableResult
    public func scheduleChatMessageNotification(
        agentId: String,
        body: String,
        messageId: String
    ) async -> String {
        configure() // Ensure categories are registered before first use
        let preview = body.count > 100 ? String(body.prefix(100)) + "..." : body

        // Create notification with thread grouping by agent
        let id = "chat-\(messageId)"
        let content = UNMutableNotificationContent()
        content.title = "Message from \(agentId)"
        content.body = preview
        content.sound = .default
        content.categoryIdentifier = Category.chatMessage.rawValue
        content.threadIdentifier = "chat-\(agentId)"
        content.userInfo = ["agentId": agentId, "messageId": messageId, "type": "chat_message"]

        let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)

        do {
            try await notificationCenter.add(request)
            await refreshPendingCount()
            print("[NotificationService] Scheduled chat notification: \(id)")
        } catch {
            print("[NotificationService] Failed to schedule chat notification: \(error.localizedDescription)")
        }

        return id
    }

    /// Schedules a task update notification.
    /// - Parameters:
    ///   - taskTitle: The task title
    ///   - updateMessage: Description of the update
    ///   - taskId: The unique task identifier
    /// - Returns: The notification identifier
    @discardableResult
    public func scheduleTaskUpdateNotification(
        taskTitle: String,
        updateMessage: String,
        taskId: String
    ) async -> String {
        return await scheduleNotification(
            title: "Task Update: \(taskTitle)",
            body: updateMessage,
            category: .taskUpdate,
            userInfo: ["taskId": taskId, "type": "task"],
            identifier: "task-\(taskId)-\(Date().timeIntervalSince1970)"
        )
    }

    /// Schedules a system alert notification.
    /// - Parameters:
    ///   - title: The alert title
    ///   - message: The alert message
    ///   - alertType: Type identifier for the alert
    /// - Returns: The notification identifier
    @discardableResult
    public func scheduleSystemAlertNotification(
        title: String,
        message: String,
        alertType: String = "general"
    ) async -> String {
        return await scheduleNotification(
            title: title,
            body: message,
            category: .systemAlert,
            userInfo: ["alertType": alertType, "type": "system"],
            identifier: "system-\(alertType)-\(Date().timeIntervalSince1970)"
        )
    }

    // MARK: - Notification Management

    /// Cancels a pending notification by identifier.
    /// - Parameter identifier: The notification identifier to cancel
    public func cancelNotification(identifier: String) {
        notificationCenter.removePendingNotificationRequests(withIdentifiers: [identifier])
        Task {
            await refreshPendingCount()
        }
    }

    /// Cancels all pending notifications.
    public func cancelAllNotifications() {
        notificationCenter.removeAllPendingNotificationRequests()
        pendingNotificationCount = 0
    }

    /// Cancels all delivered (shown) notifications.
    public func clearDeliveredNotifications() {
        notificationCenter.removeAllDeliveredNotifications()
    }

    /// Cancels delivered notifications matching a prefix.
    /// - Parameter prefix: The identifier prefix to match (e.g., "mail-" for all mail notifications)
    public func clearDeliveredNotifications(withPrefix prefix: String) async {
        let delivered = await notificationCenter.deliveredNotifications()
        let matching = delivered.filter { $0.request.identifier.hasPrefix(prefix) }
        let identifiers = matching.map { $0.request.identifier }
        notificationCenter.removeDeliveredNotifications(withIdentifiers: identifiers)
    }

    /// Refreshes the count of pending notifications.
    private func refreshPendingCount() async {
        let pending = await notificationCenter.pendingNotificationRequests()
        pendingNotificationCount = pending.count
    }

    // MARK: - Badge Management

    /// Updates the app badge count.
    /// - Parameter count: The badge count (0 to clear)
    public func setBadgeCount(_ count: Int) async {
        do {
            try await notificationCenter.setBadgeCount(count)
        } catch {
            print("[NotificationService] Failed to set badge count: \(error.localizedDescription)")
        }
    }

    /// Clears the app badge.
    public func clearBadge() async {
        await setBadgeCount(0)
    }

    // MARK: - New Mail Processing

    /// Processes an array of messages to detect and notify about new unread mail.
    ///
    /// This method checks each message against the known mail IDs in AppState.
    /// For any new unread messages, it schedules a local notification.
    ///
    /// - Parameter messages: The array of messages to process
    /// - Returns: The number of new notifications scheduled
    @discardableResult
    public func processNewMessages(_ messages: [Message]) async -> Int {
        configure() // Ensure categories are registered before first use
        guard isAuthorized else {
            print("[NotificationService] Skipping new mail notifications - not authorized")
            return 0
        }

        // Extract all message IDs
        let allIds = Set(messages.map { $0.id })

        // Find new IDs using AppState
        let newIds = AppState.shared.addMailIds(allIds)

        guard !newIds.isEmpty else {
            return 0
        }

        // Filter to only new unread messages
        let newUnreadMessages = messages.filter { newIds.contains($0.id) && !$0.read }

        guard !newUnreadMessages.isEmpty else {
            return 0
        }

        print("[NotificationService] Processing \(newUnreadMessages.count) new unread messages")

        // Schedule notifications for new unread messages
        var scheduledCount = 0
        for message in newUnreadMessages {
            await scheduleNewMailNotification(
                from: message.from,
                subject: message.subject,
                mailId: message.id
            )
            scheduledCount += 1
        }

        // Update badge with total unread count
        let totalUnread = messages.filter { !$0.read }.count
        await setBadgeCount(totalUnread)

        return scheduledCount
    }
}

// MARK: - UNUserNotificationCenterDelegate

extension NotificationService: UNUserNotificationCenterDelegate {
    /// Called when a notification is about to be presented while the app is in foreground.
    /// Suppresses banner and sound when the user is already viewing the relevant agent's chat.
    ///
    /// Uses the completion handler version (not async) to guarantee correct main thread
    /// dispatch via GCD, avoiding Swift concurrency threading issues.
    nonisolated public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let userInfo = notification.request.content.userInfo
        let category = notification.request.content.categoryIdentifier
        let type = userInfo["type"] as? String

        // Check if this is a chat/agent message notification
        let isChatNotification = type == "chat_message"
            || category == Category.chatMessage.rawValue
            || category == Category.agentMessage.rawValue

        if isChatNotification, let agentId = userInfo["agentId"] as? String {
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    let shouldSuppress = self.shouldSuppressBanner(forAgentId: agentId)
                    completionHandler(shouldSuppress ? [.badge] : [.banner, .sound, .badge])
                }
            }
        } else {
            completionHandler([.banner, .sound, .badge])
        }
    }

    /// Determines if a chat notification banner should be suppressed for the given agent.
    /// Returns true when the user is currently viewing that agent's chat.
    public func shouldSuppressBanner(forAgentId agentId: String) -> Bool {
        return isViewingChat && activeViewingAgentId == agentId
    }

    /// Called when the user interacts with a notification (tap, action button, etc.).
    ///
    /// Uses the completion handler version (not async) to guarantee correct main thread
    /// dispatch via GCD. The async version runs on Swift's cooperative thread pool which
    /// causes "Call must be made on main thread" crashes on cold start, even with
    /// MainActor.run, because UIKit/SwiftUI check for the actual main dispatch queue.
    nonisolated public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        let actionId = response.actionIdentifier
        let notification = response.notification

        // Allow or Deny on a session's prompt: answered in the background, and the system waits for
        // the answer to go out before it suspends the app again.
        if actionId == Action.allowPrompt.rawValue || actionId == Action.denyPrompt.rawValue {
            let answer: SessionPromptAnswer = actionId == Action.allowPrompt.rawValue ? .allow : .deny()
            Task { @MainActor in
                await self.answerPrompt(from: userInfo, with: answer, using: AppState.shared.apiClient)
                completionHandler()
            }
            return
        }

        print("[NotificationService] Received action: \(actionId) for notification: \(response.notification.request.identifier)")

        // Dispatch to actual main queue — GCD guarantees this is the real main thread
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                switch actionId {
                case UNNotificationDefaultActionIdentifier, Action.view.rawValue:
                    self.handleNotificationTap(userInfo: userInfo)

                case Action.markRead.rawValue:
                    self.handleMarkRead(userInfo: userInfo)

                case Action.snooze.rawValue:
                    self.handleSnoozeSync(originalNotification: notification)

                case UNNotificationDismissActionIdentifier, Action.dismiss.rawValue:
                    break

                default:
                    print("[NotificationService] Unknown action: \(actionId)")
                }
            }

            completionHandler()
        }
    }

    // MARK: - Action Handlers

    /// Handles notification tap by posting navigation notifications.
    private func handleNotificationTap(userInfo: [AnyHashable: Any]) {
        guard let type = userInfo["type"] as? String else { return }

        switch type {
        case "mail":
            if let mailId = userInfo["mailId"] as? String {
                NotificationCenter.default.post(
                    name: .navigateToMail,
                    object: nil,
                    userInfo: ["mailId": mailId]
                )
            }

        case "chat_message":
            if let agentId = userInfo["agentId"] as? String {
                self.pendingDeepLinkAgentId = agentId
                NotificationCenter.default.post(
                    name: .navigateToChat,
                    object: nil,
                    userInfo: ["agentId": agentId]
                )
            }

        case "session_prompt":
            if let promptId = userInfo["promptId"] as? String {
                self.pendingDeepLinkPromptId = promptId
                NotificationCenter.default.post(
                    name: .navigateToSessionPrompt,
                    object: nil,
                    userInfo: ["promptId": promptId]
                )
            }

        case "task":
            if let taskId = userInfo["taskId"] as? String {
                NotificationCenter.default.post(
                    name: .navigateToTask,
                    object: nil,
                    userInfo: ["taskId": taskId]
                )
            }

        default:
            break
        }
    }

    /// What came of Allow or Deny on a prompt's notification.
    enum PromptActionOutcome: Equatable {
        case answered
        /// It was answered at the Mac or in the Claude app first; nothing to do.
        case answeredElsewhere
        /// It didn't go through. The user is told, so that nobody thinks it was allowed.
        case failed(String)
    }

    /// Sends Allow or Deny from a prompt's notification. When it fails, a notification says so and
    /// opens the prompt in the app.
    @discardableResult
    func answerPrompt(
        from userInfo: [AnyHashable: Any],
        with answer: SessionPromptAnswer,
        using apiClient: APIClient
    ) async -> PromptActionOutcome {
        guard let promptId = userInfo["promptId"] as? String else {
            return .failed("The notification doesn't say which prompt it is.")
        }
        let outcome: PromptActionOutcome
        do {
            try await apiClient.answerSessionPrompt(id: promptId, answer)
            outcome = .answered
        } catch where SessionProblem.isConflict(error) {
            outcome = .answeredElsewhere
        } catch {
            outcome = .failed(SessionProblem.message(for: error))
        }
        if case .failed(let reason) = outcome {
            let agent = userInfo["agentId"] as? String ?? "The session"
            await scheduleNotification(
                title: "Not answered",
                body: "\(agent)'s prompt is still waiting: \(reason)",
                category: .sessionQuestion,
                userInfo: ["type": "session_prompt", "promptId": promptId, "agentId": agent],
                identifier: "prompt-failed-\(promptId)"
            )
        }
        return outcome
    }

    /// Handles mark-read action by posting notification.
    private func handleMarkRead(userInfo: [AnyHashable: Any]) {
        guard let mailId = userInfo["mailId"] as? String else { return }

        NotificationCenter.default.post(
            name: .markMailAsRead,
            object: nil,
            userInfo: ["mailId": mailId]
        )
    }

    /// Handles snooze by re-scheduling the notification for 15 minutes later.
    /// Uses the callback-based API to avoid async context.
    private func handleSnoozeSync(originalNotification: UNNotification) {
        let content = originalNotification.request.content.mutableCopy() as! UNMutableNotificationContent
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 15 * 60, repeats: false)
        let request = UNNotificationRequest(
            identifier: originalNotification.request.identifier + "-snoozed",
            content: content,
            trigger: trigger
        )

        UNUserNotificationCenter.current().add(request) { error in
            if let error = error {
                print("[NotificationService] Failed to snooze notification: \(error.localizedDescription)")
            }
        }
    }
}

// MARK: - Notification Names

extension Notification.Name {
    /// Posted when the user wants to navigate to a specific mail
    static let navigateToMail = Notification.Name("navigateToMail")

    /// Posted when the user wants to navigate to a specific task
    static let navigateToTask = Notification.Name("navigateToTask")

    /// Posted when the user wants to navigate to a specific agent chat
    static let navigateToChat = Notification.Name("navigateToChat")

    /// Posted when the user wants to see a session's permission prompt or question
    static let navigateToSessionPrompt = Notification.Name("navigateToSessionPrompt")

    /// Posted when the user marks mail as read from a notification
    static let markMailAsRead = Notification.Name("markMailAsRead")
}

// MARK: - Notification Error

public enum NotificationError: LocalizedError {
    case notAuthorized
    case schedulingFailed(Error)
    case categoryNotRegistered

    public var errorDescription: String? {
        switch self {
        case .notAuthorized:
            return "Notifications are not authorized"
        case .schedulingFailed(let error):
            return "Failed to schedule notification: \(error.localizedDescription)"
        case .categoryNotRegistered:
            return "Notification category not registered"
        }
    }
}
