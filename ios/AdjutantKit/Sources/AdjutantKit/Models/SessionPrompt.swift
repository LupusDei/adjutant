import Foundation

/// What a Claude Code session asks the user: permission to use a tool, or a question with options.
///
/// Claude Code shows its own dialog at the same time, at the Mac and in the Claude app, and the
/// first answer counts. So a prompt can be settled elsewhere at any moment; the server then says so
/// over the WebSocket (`session_prompt`), and answering it here is refused with a 409.
public struct SessionPrompt: Codable, Identifiable, Equatable, Hashable, Sendable {
    public enum Kind: String, Codable, Sendable {
        case permission
        case question
        /// One the app doesn't know yet.
        case unknown

        public init(from decoder: Decoder) throws {
            self = Kind(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }

    public enum Status: String, Codable, Sendable {
        /// Waits for an answer.
        case pending
        /// Answered in Adjutant.
        case answered
        /// Settled elsewhere: at the Mac, in the Claude app, or because the session went on.
        case resolved
        case unknown

        public init(from decoder: Decoder) throws {
            self = Status(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }

    public struct Option: Codable, Equatable, Hashable, Sendable {
        public let label: String
        public let description: String?

        public init(label: String, description: String?) {
            self.label = label
            self.description = description
        }
    }

    public struct Question: Codable, Equatable, Hashable, Sendable {
        /// The text, which is also the key of its answer.
        public let question: String
        /// A short title, such as "Database".
        public let header: String?
        public let options: [Option]
        /// Whether more than one option may be chosen.
        public let multiSelect: Bool

        public init(question: String, header: String?, options: [Option], multiSelect: Bool) {
            self.question = question
            self.header = header
            self.options = options
            self.multiSelect = multiSelect
        }
    }

    /// An "always" choice that Claude Code suggested, such as an allow rule.
    public struct AlwaysChoice: Codable, Equatable, Hashable, Sendable {
        public let index: Int
        public let label: String

        public init(index: Int, label: String) {
            self.index = index
            self.label = label
        }
    }

    public let id: String
    public let sessionId: String
    /// The agent the session is in Adjutant.
    public let agentId: String
    public let projectId: String?
    public let projectName: String?
    public let kind: Kind
    public let toolName: String
    /// "Bash", or "github: get_issue" for a tool of an MCP server.
    public let toolLabel: String
    /// What the call would do, shortened and without secrets: the command, the file, the URL.
    public let summary: String
    /// What Claude says the call is for.
    public let description: String?
    public let questions: [Question]
    public let always: [AlwaysChoice]
    /// Claude Code's own name of the mode, such as "default".
    public let permissionMode: String?
    /// Whether Adjutant started the session, so that nobody sits at its terminal.
    public let startedByAdjutant: Bool
    public let status: Status
    /// How it was settled, in words.
    public let outcome: String?
    public let createdAt: String
    public let resolvedAt: String?

    public init(
        id: String,
        sessionId: String,
        agentId: String,
        projectId: String?,
        projectName: String?,
        kind: Kind,
        toolName: String,
        toolLabel: String,
        summary: String,
        description: String?,
        questions: [Question],
        always: [AlwaysChoice],
        permissionMode: String?,
        startedByAdjutant: Bool,
        status: Status,
        outcome: String?,
        createdAt: String,
        resolvedAt: String?
    ) {
        self.id = id
        self.sessionId = sessionId
        self.agentId = agentId
        self.projectId = projectId
        self.projectName = projectName
        self.kind = kind
        self.toolName = toolName
        self.toolLabel = toolLabel
        self.summary = summary
        self.description = description
        self.questions = questions
        self.always = always
        self.permissionMode = permissionMode
        self.startedByAdjutant = startedByAdjutant
        self.status = status
        self.outcome = outcome
        self.createdAt = createdAt
        self.resolvedAt = resolvedAt
    }

    public var isPending: Bool { status == .pending }

    /// What a permission prompt asks for, as the start of a sentence, in the web app's words.
    public var wants: String {
        switch toolName {
        case "Bash", "PowerShell": return "wants to run"
        case "Edit", "MultiEdit", "Write", "NotebookEdit": return "wants to change"
        case "WebFetch": return "wants to open"
        default: return "wants to use \(toolLabel)"
        }
    }

    /// The line above what it asks: "raynor wants to run:" or "raynor asks:".
    public var asks: String {
        kind == .question ? "\(agentId) asks:" : "\(agentId) \(wants):"
    }
}

/// An answer, as `POST /api/prompts/:id/answer` takes it.
public enum SessionPromptAnswer: Encodable, Equatable, Sendable {
    case allow
    /// For a question, this skips it.
    case deny(message: String? = nil)
    /// One of the prompt's `always` choices, by its index.
    case always(index: Int)
    /// Question text → the chosen labels, or a text of one's own. A question that takes one answer
    /// gets a single string, as Claude Code expects.
    case answer([String: [String]], multiSelect: Set<String> = [])

    private enum CodingKeys: String, CodingKey {
        case choice, message, index, answers
    }

    private struct AnswerValue: Encodable {
        let labels: [String]
        let many: Bool

        func encode(to encoder: Encoder) throws {
            var container = encoder.singleValueContainer()
            if many {
                try container.encode(labels)
            } else {
                try container.encode(labels.first ?? "")
            }
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .allow:
            try container.encode("allow", forKey: .choice)
        case .deny(let message):
            try container.encode("deny", forKey: .choice)
            try container.encodeIfPresent(message, forKey: .message)
        case .always(let index):
            try container.encode("always", forKey: .choice)
            try container.encode(index, forKey: .index)
        case .answer(let answers, let multiSelect):
            try container.encode("answer", forKey: .choice)
            var encoded: [String: AnswerValue] = [:]
            for (question, labels) in answers {
                encoded[question] = AnswerValue(labels: labels, many: multiSelect.contains(question))
            }
            try container.encode(encoded, forKey: .answers)
        }
    }

    /// The answer to a prompt's questions, from what was chosen for each. A question that takes
    /// one answer gets the first label; one that takes many gets them all.
    public static func answering(_ prompt: SessionPrompt, with chosen: [String: [String]]) -> SessionPromptAnswer {
        var answers: [String: [String]] = [:]
        var many = Set<String>()
        for question in prompt.questions {
            answers[question.question] = chosen[question.question] ?? []
            if question.multiSelect { many.insert(question.question) }
        }
        return .answer(answers, multiSelect: many)
    }
}
