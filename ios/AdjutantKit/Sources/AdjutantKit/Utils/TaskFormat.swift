import Foundation

// Wording shared by every screen that shows tasks. It matches the web app's
// `frontend/src/components/tasks/task-format.ts`.

extension TaskItem {
    /// The id of the person using the app, wherever a task records a person.
    public static let you = "user"
}

extension TaskItem.Status {
    /// In the order screens show them: what is moving comes first.
    public static let displayOrder: [TaskItem.Status] = [.inProgress, .todo, .done]

    public var label: String {
        switch self {
        case .todo: return "To do"
        case .inProgress: return "In progress"
        case .done: return "Done"
        }
    }

    /// A terminal-style checkbox.
    public var mark: String {
        switch self {
        case .todo: return "[ ]"
        case .inProgress: return "[>]"
        case .done: return "[x]"
        }
    }
}

extension TaskItem.Priority {
    public var label: String {
        switch self {
        case .high: return "High"
        case .normal: return "Normal"
        case .low: return "Low"
        }
    }
}

public enum TaskFormat {
    /// How to name a person in running text.
    public static func person(_ name: String) -> String {
        name == TaskItem.you ? "you" : name
    }

    /// How long ago something happened, in words. A date once it is more than a week ago.
    public static func age(of date: Date, now: Date = Date()) -> String {
        let minute = 60.0, hour = 60 * minute, day = 24 * hour
        let elapsed = now.timeIntervalSince(date)
        switch elapsed {
        case ..<minute: return "just now"
        case ..<hour: return "\(Int(elapsed / minute)) min ago"
        case ..<day: return "\(Int(elapsed / hour)) h ago"
        case ..<(2 * day): return "yesterday"
        case ..<(7 * day): return "\(Int(elapsed / day)) days ago"
        default:
            let isThisYear = Calendar.current.isDate(date, equalTo: now, toGranularity: .year)
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US")
            formatter.dateFormat = isThisYear ? "MMM d" : "MMM d, yyyy"
            return formatter.string(from: date)
        }
    }

    /// Where a task came from, when it was finished and what it cost, in dollars.
    public static func history(
        of task: TaskItem,
        project: String? = nil,
        cost: Double?,
        now: Date = Date()
    ) -> String {
        var sentences: [String] = []
        if let created = task.createdDate {
            let added = project.map { "Added to \($0)" } ?? "Added"
            sentences.append("\(added) by \(person(task.createdBy)) \(age(of: created, now: now)).")
        }
        if let completed = task.completedDate {
            sentences.append("Finished \(age(of: completed, now: now)).")
        }
        if let cost, cost > 0 {
            sentences.append(String(format: "Cost so far $%.2f.", cost))
        }
        return sentences.joined(separator: " ")
    }

    /// What to ask before deleting. Subtasks go with their task, so say so.
    public static func deleteQuestion(for task: TaskItem) -> String {
        switch task.subtaskCount {
        case 0: return "Delete \(task.id)?"
        case 1: return "Delete \(task.id) and its subtask?"
        default: return "Delete \(task.id) and its \(task.subtaskCount) subtasks?"
        }
    }

    /// Why a request failed, in words that can follow "T-7 was not changed."
    public static func reason(for error: Error) -> String {
        if case .serverError(let answer)? = error as? APIClientError { return answer.message }
        return error.localizedDescription
    }
}

/// An edit to a text field that wraps but holds a single line, such as a title.
public struct OneLineEdit {
    /// What the field should hold now.
    public let text: String
    /// Return adds or saves, so it must not end up in the text.
    public let pressedReturn: Bool

    public init(from old: String, to new: String) {
        pressedReturn = new.count == old.count + 1 && new.filter { !$0.isNewline } == old
        text = pressedReturn ? old : new.split(whereSeparator: \.isNewline).joined(separator: " ")
    }
}
