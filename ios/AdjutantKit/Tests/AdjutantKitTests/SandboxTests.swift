import Combine
import XCTest
@testable import AdjutantKit

/// Every request the app makes, sent to a real server.
///
/// The other tests answer with data that somebody typed in. They can't notice when the server lacks
/// a route, or sends something that the app can't read. To run these, start `npm run sandbox` in the
/// main folder, and then:
///
///     ADJUTANT_SANDBOX=http://127.0.0.1:4310 swift test --filter SandboxTests
///
/// They add and change data, so they only run against a server that has the sample project.
final class SandboxTests: XCTestCase {
    private var client: APIClient!
    private var project: Project!
    /// An agent, for what only agents can do.
    private var agent: SandboxAgent!
    private let unique = UUID().uuidString.prefix(8).lowercased()

    override func setUp() async throws {
        guard let address = ProcessInfo.processInfo.environment["ADJUTANT_SANDBOX"] else {
            throw XCTSkip("Needs a running sandbox. How to start it is at the top of this file.")
        }
        let url = try XCTUnwrap(URL(serverAddress: address))
        client = APIClient(configuration: APIClientConfiguration(baseURL: url, retryPolicy: .none))
        project = try await XCTUnwrapAsync(
            try await client.getProjects().first { $0.name == "corner-shop" },
            "This is not the sandbox, so nothing was changed."
        )
        agent = try await SandboxAgent(name: "kerrigan", project: project.path, web: url)
    }

    // MARK: - Overview

    func testOverview() async throws {
        let status = try await client.getStatus()
        XCTAssertEqual(status.workspace.name, project.name)

        let overview = try await client.getGlobalOverview()
        XCTAssertTrue(overview.projects.contains { $0.id == project.id })
        XCTAssertTrue(overview.agents.contains { $0.name == "raynor" })

        let all = try await client.getOverviewProjects()
        let some = try await client.getOverviewProjects(projectIds: [project.id])
        XCTAssertTrue(all.projects.contains { $0.id == project.id })
        XCTAssertEqual(some.projects.map(\.id), [project.id])
    }

    func testTimeline() async throws {
        let task = try await client.createTask(NewTask(projectId: project.id, title: "Seen on the timeline \(unique)"))
        _ = try await agent.use("set_status", ["status": "working", "task": "Counting \(unique)"])

        let newest = try await client.getTimelineEvents(limit: 50)
        XCTAssertNotNil(newest.events.first?.date)
        let own = try await client.getTimelineEvents(agentId: agent.name, limit: 5)
        XCTAssertFalse(own.events.isEmpty)
        XCTAssertTrue(own.events.allSatisfy { $0.agentId == agent.name })
        let ofTask = try await client.getTimelineEvents(taskId: task.id)
        XCTAssertTrue(ofTask.events.allSatisfy { $0.taskId == task.id })

        let last = try XCTUnwrap(newest.events.last)
        let older = try await client.getTimelineEvents(before: last.createdAt, limit: 5)
        XCTAssertFalse(older.events.contains { $0.id == newest.events.first?.id })
    }

    // MARK: - Tasks

    func testTasks() async throws {
        let parent = try await client.createTask(NewTask(
            projectId: project.id, title: "Paint the door \(unique)", description: "Green.", priority: .high, assignee: "raynor"
        ))
        XCTAssertEqual(parent.status, .todo)
        XCTAssertEqual(parent.priority, .high)
        XCTAssertEqual(parent.assignee, "raynor")
        XCTAssertNotNil(parent.createdDate)

        let child = try await client.createTask(NewTask(projectId: project.id, title: "Buy paint \(unique)", parentId: parent.id))
        let started = try await client.updateTask(id: child.id, TaskChanges(status: .inProgress, assignment: .to("nova")))
        XCTAssertEqual(started.status, .inProgress)
        XCTAssertEqual(started.assignee, "nova")
        let released = try await client.updateTask(id: child.id, TaskChanges(
            title: "Buy green paint \(unique)", description: "One can", priority: .low, assignment: .nobody
        ))
        XCTAssertNil(released.assignee)
        XCTAssertEqual(released.priority, .low)

        let detail = try await client.getTask(id: parent.id)
        XCTAssertEqual(detail.subtasks.map(\.id), [child.id])
        let ofChild = try await client.getTask(id: child.id)
        XCTAssertEqual(ofChild.parent?.id, parent.id)

        let found = try await client.listTasks(projectId: project.id, search: String(unique))
        XCTAssertEqual(Set(found.map(\.id)), [parent.id, child.id])
        let topLevel = try await client.listTasks(projectId: project.id, topLevelOnly: true, search: String(unique), limit: 10)
        XCTAssertEqual(topLevel.map(\.id), [parent.id])
        let hers = try await client.listTasks(status: .all, assignee: "raynor", search: String(unique))
        XCTAssertEqual(hers.map(\.id), [parent.id])

        let finished = try await client.updateTask(id: parent.id, TaskChanges(status: .done))
        XCTAssertNotNil(finished.completedDate)
        let done = try await client.listTasks(projectId: project.id, status: .done, search: String(unique))
        XCTAssertEqual(Set(done.map(\.id)), [parent.id, child.id], "Finishing a task finishes its subtasks.")

        let cost = try await client.getTaskCost(taskId: parent.id)
        XCTAssertEqual(cost.totalCost, 0)

        try await client.deleteTask(id: parent.id)
        let left = try await client.listTasks(status: .all, search: String(unique))
        XCTAssertTrue(left.isEmpty)
        await XCTAssertRefused("NOT_FOUND") { try await self.client.getTask(id: parent.id) }
    }

    // MARK: - Chat

    func testDirectMessages() async throws {
        let sent = try await client.sendChatMessage(agentId: agent.name, body: "Is the door painted? \(unique)")
        _ = try await agent.use("send_message", ["to": "user", "body": "It is **green** now. \(unique)"])

        let messages = try await client.getDirectMessages(with: agent.name).items
        let question = try XCTUnwrap(messages.first { $0.id == sent.messageId })
        let answer = try XCTUnwrap(messages.last)
        XCTAssertTrue(question.isFromUser)
        XCTAssertFalse(answer.isFromUser)
        XCTAssertNotNil(answer.date)
        let conversation = Conversation.directId(with: agent.name)
        XCTAssertEqual(question.conversationId, conversation)
        XCTAssertEqual(answer.conversationId, conversation)

        let mine = try await client.getConversations().conversations
        XCTAssertTrue(mine.contains { $0.id == conversation && $0.kind == .dm })
        let page = try await client.getDirectMessages(with: agent.name, limit: 1)
        XCTAssertEqual(page.items.map(\.id), [answer.id])
        XCTAssertTrue(page.hasMore)
        let older = try await client.getDirectMessages(with: agent.name, before: answer)
        XCTAssertTrue(older.items.contains { $0.id == question.id })
        XCTAssertFalse(older.items.contains { $0.id == answer.id })
        let unused = try await client.getDirectMessages(with: "newcomer-\(unique)")
        XCTAssertEqual(unused.items, [])

        let found = try await client.searchMessages(query: "green \(unique)", conversationId: conversation)
        XCTAssertEqual(found.map(\.id), [answer.id])

        let unread = try await client.getUnreadCounts().counts
        XCTAssertGreaterThan(unread.first { $0.agentId == agent.name }?.count ?? 0, 0)
        _ = try await client.markMessageRead(messageId: answer.id)
        _ = try await client.markAllMessagesRead(agentId: agent.name)
        let after = try await client.getUnreadCounts().counts
        XCTAssertEqual(after.first { $0.agentId == agent.name }?.count ?? 0, 0)
    }

    func testPicturesInMessages() async throws {
        let dot = try XCTUnwrap(Data(base64Encoded:
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        ))
        let upload = try await client.uploadImage(data: dot, filename: "dot.png", mimeType: "image/png")
        let sent = try await client.sendChatMessage(agentId: agent.name, body: "", attachmentIds: [upload.id])

        let message = try await client.getDirectMessages(with: agent.name).items.first { $0.id == sent.messageId }
        let picture = try XCTUnwrap(message?.imageAttachments.first)
        XCTAssertEqual(picture.filename, "dot.png")
        let stored = try await client.fetchUploadData(id: picture.id)
        XCTAssertFalse(stored.isEmpty)
    }

    func testChannels() async throws {
        let channel = try await client.createChannel(title: "The shop \(unique)")
        try await client.joinChannel(channelId: channel.id, memberId: agent.name, memberKind: .agent)
        _ = try await client.postToChannel(channelId: channel.id, body: "Good morning")
        _ = try await agent.use("send_message", ["to": channel.id, "conversationId": channel.id, "body": "Morning!"])

        let listed = try await client.listChannels().channels.first { $0.id == channel.id }
        XCTAssertEqual(listed?.memberCount, 2)
        let members = try await client.getChannelMembers(channelId: channel.id)
        XCTAssertEqual(Set(members.map(\.memberId)), ["user", agent.name])
        let messages = try await client.getConversationMessages(conversationId: channel.id).items
        XCTAssertEqual(messages.map(\.body), ["Good morning", "Morning!"])

        try await client.leaveChannel(channelId: channel.id, memberId: agent.name)
        let left = try await client.getChannelMembers(channelId: channel.id)
        XCTAssertEqual(left.map(\.memberId), ["user"])
    }

    @MainActor
    func testLiveMessages() async throws {
        let channel = try await client.createChannel(title: "Live \(unique)")
        try await client.joinChannel(channelId: channel.id, memberId: agent.name, memberKind: .agent)

        let socket = WebSocketClient(baseURL: client.configuration.baseURL)
        defer { socket.disconnect() }
        let connected = expectation(description: "connected")
        let direct = expectation(description: "a direct message")
        let posted = expectation(description: "a message in the channel")
        var subscriptions = Set<AnyCancellable>()
        socket.connectionStateSubject.first { $0 == .connected }.sink { _ in connected.fulfill() }.store(in: &subscriptions)
        socket.messageSubject
            .filter { $0.type == "chat_message" }
            .sink { [unique] message in
                if message.body == "Direct \(unique)" { direct.fulfill() }
                if message.body == "Channel \(unique)", message.conversationId == channel.id { posted.fulfill() }
            }
            .store(in: &subscriptions)

        socket.connect()
        await fulfillment(of: [connected], timeout: 10)
        socket.subscribeToChannel(channel.id)
        _ = try await agent.use("send_message", ["to": "user", "body": "Direct \(unique)"])
        _ = try await agent.use("send_message", ["to": channel.id, "conversationId": channel.id, "body": "Channel \(unique)"])
        await fulfillment(of: [direct, posted], timeout: 10)
    }

    // MARK: - Questions

    func testQuestions() async throws {
        let options = ["Green", "Red"]
        let first = try await agent.use("file_question", [
            "body": "Which color? \(unique)", "context": "For the door.", "category": "decision",
            "urgency": "blocking", "suggestedOptions": options,
        ])
        let second = try await agent.use("file_question", [
            "body": "Is the shop open? \(unique)", "category": "action_required", "urgency": "low",
        ])
        let open = try await client.listQuestions(projectId: project.id, agentId: agent.name)
        let color = try XCTUnwrap(open.first { $0.body.contains("Which color? \(unique)") }, "\(first)")
        let other = try XCTUnwrap(open.first { $0.body.contains("Is the shop open? \(unique)") }, "\(second)")
        XCTAssertEqual(color.suggestedOptions, options)
        XCTAssertEqual(color.category, .decision)

        try await client.answerQuestion(questionId: color.id, answerBody: "It suits the sign.", chosenOption: "Green")
        try await client.dismissQuestion(questionId: other.id)

        let answered = try await client.listQuestions(status: .answered, agentId: agent.name).first { $0.id == color.id }
        XCTAssertEqual(answered?.chosenOption, "Green")
        XCTAssertNotNil(answered?.answeredAt)
        let dismissed = try await client.listQuestions(status: .dismissed, category: .actionRequired, urgency: .low)
        XCTAssertTrue(dismissed.contains { $0.id == other.id })
    }

    // MARK: - Proposals and pages

    func testProposals() async throws {
        _ = try await agent.use("create_proposal", [
            "title": "Open on Sundays \(unique)", "description": "## Why\n\nPeople ask for it.", "type": "product",
        ])
        let pending = try await client.fetchProposals(status: .pending, type: .product, project: project.id)
        let proposal = try XCTUnwrap(pending.first { $0.title == "Open on Sundays \(unique)" })
        XCTAssertNotNil(proposal.createdDate)
        XCTAssertNil(client.shareURL(of: proposal))

        let published = try await client.publishProposal(id: proposal.id)
        let link = try XCTUnwrap(client.shareURL(of: published))
        let page = try await XCTOpen(link)
        XCTAssertTrue(page.contains("Open on Sundays \(unique)"))
        let hidden = try await client.unpublishProposal(id: proposal.id)
        XCTAssertFalse(hidden.isPublished)

        let comment = try await client.postComment(proposalId: proposal.id, author: "user", body: "From ten to two?")
        XCTAssertNotNil(comment.createdDate)
        let comments = try await client.fetchComments(proposalId: proposal.id)
        XCTAssertEqual(comments.map(\.id), [comment.id])
        _ = try await agent.use("revise_proposal", [
            "id": proposal.id, "description": "## Why\n\nPeople ask for it.\n\nFrom ten to two.", "changelog": "Added the hours",
        ])
        let revisions = try await client.fetchRevisions(proposalId: proposal.id)
        XCTAssertEqual(revisions.last?.changelog, "Added the hours")
        XCTAssertNotNil(revisions.last?.createdDate)

        for status in [ProposalStatus.accepted, .completed, .dismissed] {
            let changed = try await client.updateProposalStatus(id: proposal.id, status: status)
            XCTAssertEqual(changed.status, status)
        }
        let one = try await client.getProposal(id: proposal.id)
        XCTAssertEqual(one.status, .dismissed)
    }

    func testPages() async throws {
        let page = try await client.createArtifact(title: "Opening hours \(unique)", html: "<h1>From ten to two</h1>")
        XCTAssertNotNil(page.createdDate)
        let listed = try await client.fetchArtifacts()
        XCTAssertTrue(listed.contains { $0.id == page.id })
        let document = try await client.downloadArtifactDocument(id: page.id)
        XCTAssertTrue(document.contains("From ten to two"))

        let published = try await client.publishArtifact(id: page.id)
        let seen = try await XCTOpen(try XCTUnwrap(client.shareURL(of: published)))
        XCTAssertTrue(seen.contains("From ten to two"))
        let hidden = try await client.unpublishArtifact(id: page.id)
        XCTAssertFalse(hidden.isPublished)

        try await client.deleteArtifact(id: page.id)
        await XCTAssertRefused("NOT_FOUND") { try await self.client.getArtifact(id: page.id) }
    }

    // MARK: - Projects

    func testProjects() async throws {
        let made = try await client.createProject(CreateProjectRequest(name: "second-shop-\(unique)", empty: true))
        let same = try await client.getProject(id: made.id)
        XCTAssertEqual(same.name, made.name)

        let unset = try await client.getProjectStyleGuide(projectId: made.id)
        XCTAssertNil(unset.brandColorPrimary)
        let set = try await client.updateProjectStyleGuide(projectId: made.id, primary: "#2a9d8f", secondary: "#fff")
        XCTAssertEqual(set.brandColorPrimary, "#2a9d8f")
        let cleared = try await client.updateProjectStyleGuide(projectId: made.id, primary: "", secondary: nil)
        XCTAssertNil(cleared.brandColorPrimary)

        let developing = try await client.updateProjectAutoDevelop(projectId: made.id, autoDevelop: true, visionContext: "Sell more")
        XCTAssertEqual(developing.autoDevelop, true)
        let progress = try await client.getAutoDevelopStatus(projectId: made.id)
        XCTAssertTrue(progress.enabled)
        let stopped = try await client.updateProjectAutoDevelop(projectId: made.id, autoDevelop: false)
        XCTAssertEqual(stopped.autoDevelop, false)

        let removed = try await client.deleteProject(id: made.id)
        XCTAssertTrue(removed.deleted)
        _ = try await client.discoverProjects()
    }

    func testProjectFiles() async throws {
        let files = try await client.listProjectFiles(projectId: project.id)
        let readme = try XCTUnwrap(files.first { $0.name == "README.md" })
        XCTAssertFalse(readme.isDirectory)
        let content = try await client.readProjectFile(projectId: project.id, path: readme.path)
        XCTAssertTrue(content.content.contains("Corner shop"))
    }

    // MARK: - Agents

    func testAgents() async throws {
        let agents = try await client.getAgents()
        XCTAssertEqual(agents.first { $0.name == "raynor" }?.status, .working)
        let assignable = try await client.getAssignableAgents()
        XCTAssertTrue(assignable.contains("nova"))
        _ = try await client.getSessions()
        _ = try await client.getSwarms()
        _ = try await client.broadcastStatusRequest()

        let callsigns = try await client.getCallsigns()
        let name = try XCTUnwrap(callsigns.first).name
        let off = try await client.toggleCallsign(name: name, enabled: false)
        XCTAssertEqual(off.enabled, false)
        _ = try await client.toggleAllCallsigns(enabled: true)
        let toggles = try await client.getCallsignToggles()
        XCTAssertTrue(toggles.masterEnabled)

        // There is no tmux in the sandbox. What counts is that the app can show why it didn't work.
        await XCTAssertRefused { try await self.client.spawnAgent(projectId: self.project.id) }
        await XCTAssertRefused("NOT_FOUND") { try await self.client.getSession(id: "nobody") }
    }

    func testPermissions() async throws {
        let before = try await client.getPermissionConfig()
        let after = try await client.updatePermissionConfig(PermissionConfigUpdate(
            defaultMode: before.defaultMode, toolOverrides: ["Bash": "manual"]
        ))
        XCTAssertEqual(after.toolOverrides["Bash"], "manual")
        let mode = try await client.getSessionPermissionMode(sessionId: "anybody")
        XCTAssertEqual(mode.mode, after.defaultMode)
    }

    func testPersonas() async throws {
        let made = try await client.createPersona(CreatePersonaRequest(
            name: "Painter \(unique)", description: "Likes doors", traits: TraitValues(uiuxFocus: 9)
        ))
        XCTAssertEqual(made.traits.uiuxFocus, 9)
        let renamed = try await client.updatePersona(id: made.id, UpdatePersonaRequest(description: "Likes green doors"))
        XCTAssertEqual(renamed.description, "Likes green doors")
        let prompt = try await client.getPersonaPrompt(id: made.id)
        XCTAssertTrue(prompt.prompt.contains("Painter \(unique)"))
        let all = try await client.getPersonas(includeCallsign: true)
        XCTAssertTrue(all.contains { $0.id == made.id })
        let one = try await client.getPersona(id: made.id)
        XCTAssertEqual(one.traits, made.traits)
        try await client.deletePersona(id: made.id)
        await XCTAssertRefused("NOT_FOUND") { try await self.client.getPersona(id: made.id) }
    }

    // MARK: - Costs, devices and voice

    func testCosts() async throws {
        _ = try await client.getCostSummary()
        _ = try await client.getBurnRate()
        let budget = try await client.createBudget(scope: "project", scopeId: project.id, amount: 20, warningPercent: 70)
        XCTAssertEqual(budget.warningPercent, 70)
        let budgets = try await client.getBudgets()
        XCTAssertTrue(budgets.contains { $0.id == budget.id })
        try await client.deleteBudget(id: budget.id)
    }

    func testDevices() async throws {
        let token = String(repeating: "ab", count: 32)
        let device = try await client.registerDeviceToken(RegisterDeviceTokenRequest(
            token: token, platform: .ios, agentId: "user", bundleId: "com.jmm.adjutant"
        ))
        XCTAssertEqual(device.token.token, token)
        let status = try await client.getAPNsStatus()
        XCTAssertFalse(status.configured)
        let removed = try await client.unregisterDeviceToken(token)
        XCTAssertTrue(removed.deleted)
    }

    func testVoice() async throws {
        let status = try await client.getVoiceStatus()
        XCTAssertFalse(status.available)
        _ = try await client.getVoiceConfig()
        let settings = try await client.getNotificationSettings()
        _ = try await client.updateNotificationSettings(settings)
        _ = try await client.getAgentVoiceConfigs()
        _ = try await client.getDefaultVoiceConfig()
        // There is no key for the voice service in the sandbox.
        await XCTAssertRefused { try await self.client.synthesizeSpeech(SynthesizeRequest(text: "Good morning")) }
    }
}

// MARK: - Helpers

/// Passes when the server refuses with an explanation, which is what the app shows.
private func XCTAssertRefused<T>(
    _ code: String? = nil, file: StaticString = #filePath, line: UInt = #line, _ request: () async throws -> T
) async {
    do {
        _ = try await request()
        XCTFail("It was not refused.", file: file, line: line)
    } catch APIClientError.serverError(let error) {
        if let code { XCTAssertEqual(error.code, code, file: file, line: line) }
        XCTAssertFalse(error.message.isEmpty, file: file, line: line)
    } catch {
        XCTFail("The app can't read the answer: \(error)", file: file, line: line)
    }
}

private func XCTUnwrapAsync<T>(
    _ value: @autoclosure () async throws -> T?, _ message: String, file: StaticString = #filePath, line: UInt = #line
) async throws -> T {
    let value = try await value()
    return try XCTUnwrap(value, message, file: file, line: line)
}

/// What somebody with the link sees.
private func XCTOpen(_ link: URL, file: StaticString = #filePath, line: UInt = #line) async throws -> String {
    let (data, response) = try await URLSession.shared.data(from: link)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, "\(link)", file: file, line: line)
    return String(decoding: data, as: UTF8.self)
}

/// Uses the server the way Claude Code does: over MCP, at the port after the web app's.
private struct SandboxAgent {
    let name: String
    private let url: URL
    private let project: String
    private var session: String?

    init(name: String, project: String, web: URL) async throws {
        self.name = name
        self.project = project
        var address = try XCTUnwrap(URLComponents(url: web, resolvingAgainstBaseURL: false))
        address.port = try XCTUnwrap(address.port) + 1
        address.path = "/mcp"
        url = try XCTUnwrap(address.url)

        let (_, response) = try await send("initialize", [
            "protocolVersion": "2025-03-26", "capabilities": [:] as [String: String],
            "clientInfo": ["name": "sandbox-tests", "version": "1"],
        ])
        session = response.value(forHTTPHeaderField: "mcp-session-id")
    }

    /// Returns what the tool answers. A refusal fails the test.
    func use(_ tool: String, _ arguments: [String: Any]) async throws -> String {
        let (data, _) = try await send("tools/call", ["name": tool, "arguments": arguments])
        let result = try XCTUnwrap(data["result"] as? [String: Any], "\(data)")
        let text = ((result["content"] as? [[String: Any]])?.first?["text"] as? String) ?? ""
        XCTAssertFalse(result["isError"] as? Bool ?? false, text)
        XCTAssertFalse(text.hasPrefix("{\"error\""), text)
        return text
    }

    private func send(_ method: String, _ parameters: [String: Any]) async throws -> ([String: Any], HTTPURLResponse) {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue(name, forHTTPHeaderField: "X-Agent-Id")
        request.setValue(project, forHTTPHeaderField: "X-Project-Root")
        request.setValue(session, forHTTPHeaderField: "mcp-session-id")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "jsonrpc": "2.0", "id": 1, "method": method, "params": parameters,
        ])
        let (data, response) = try await URLSession.shared.data(for: request)
        // The answer is one event in a stream: "event: message", then "data: {…}".
        let line = String(decoding: data, as: UTF8.self).split(separator: "\n").first { $0.hasPrefix("data: ") }
        let json = try XCTUnwrap(line, String(decoding: data, as: UTF8.self)).dropFirst("data: ".count)
        return (
            try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]),
            try XCTUnwrap(response as? HTTPURLResponse)
        )
    }
}
