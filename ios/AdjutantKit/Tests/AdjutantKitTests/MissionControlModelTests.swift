import XCTest
@testable import AdjutantKit

/// Decoding of `GET /api/overview/projects`. The JSON is copied from a real response.
final class MissionControlModelTests: XCTestCase {

    static let sampleJSON = """
    {
      "projects": [
        {
          "projectId": "0e578d15",
          "name": "adjutant",
          "completionPercent": 25,
          "tasksTodo": 6,
          "tasksInProgress": 2,
          "agents": [
            { "id": "raynor", "status": "working" },
            { "id": "nova", "status": "blocked" },
            { "id": "probe", "status": "idle" }
          ],
          "agentCount": 3,
          "status": "blocked",
          "activeTasks": [
            {
              "id": "T-134",
              "title": "Replace Beads and Epics with Tasks in the iOS app",
              "completionPercent": 33,
              "subtasksDone": 1,
              "subtasksTotal": 3,
              "agents": [{ "id": "raynor", "status": "working" }],
              "activityLevel": 0.413,
              "status": "on_track"
            },
            {
              "id": "T-139",
              "title": "Fix the questions badge, which only updates after a reload",
              "completionPercent": 0,
              "subtasksDone": 0,
              "subtasksTotal": 0,
              "agents": [{ "id": "nova", "status": "blocked" }],
              "activityLevel": 0.413,
              "status": "blocked"
            }
          ],
          "activityLevel": 0.656
        },
        {
          "projectId": "3ba5667d",
          "name": "syl",
          "completionPercent": 0,
          "tasksTodo": 1,
          "tasksInProgress": 0,
          "agents": [],
          "agentCount": 0,
          "status": "needs_input",
          "activeTasks": [],
          "activityLevel": 0
        }
      ],
      "totals": {
        "projects": 2,
        "agentsActive": 3,
        "tasksTodo": 7,
        "tasksInProgress": 2,
        "blocked": 1,
        "needsInput": 1,
        "completionPercent": 13
      }
    }
    """

    private func decodeSample(
        replacing old: String = "", with new: String = ""
    ) throws -> OverviewProjectsResponse {
        let json = old.isEmpty ? Self.sampleJSON : Self.sampleJSON.replacingOccurrences(of: old, with: new)
        return try JSONDecoder().decode(OverviewProjectsResponse.self, from: Data(json.utf8))
    }

    // MARK: - Projects

    func testDecodesAProject() throws {
        let project = try decodeSample().projects[0]

        XCTAssertEqual(project.projectId, "0e578d15")
        XCTAssertEqual(project.id, project.projectId)
        XCTAssertEqual(project.name, "adjutant")
        XCTAssertEqual(project.completionPercent, 25)
        XCTAssertEqual(project.tasksTodo, 6)
        XCTAssertEqual(project.tasksInProgress, 2)
        XCTAssertEqual(project.agents.map(\.id), ["raynor", "nova", "probe"])
        XCTAssertEqual(project.agentCount, 3)
        XCTAssertEqual(project.statusKind, .blocked)
        XCTAssertEqual(project.activityLevel, 0.656, accuracy: 0.0001)
    }

    func testDecodesAProjectWithNothingUnderWay() throws {
        let project = try decodeSample().projects[1]

        XCTAssertTrue(project.activeTasks.isEmpty)
        XCTAssertTrue(project.agents.isEmpty)
        XCTAssertEqual(project.statusKind, .needsInput)
    }

    // MARK: - Active tasks

    func testDecodesActiveTasksInServerOrder() throws {
        let tasks = try decodeSample().projects[0].activeTasks

        XCTAssertEqual(tasks.map(\.id), ["T-134", "T-139"])
        XCTAssertEqual(tasks[0].title, "Replace Beads and Epics with Tasks in the iOS app")
        XCTAssertEqual(tasks[0].completionPercent, 33)
        XCTAssertEqual(tasks[0].subtasksDone, 1)
        XCTAssertEqual(tasks[0].subtasksTotal, 3)
        XCTAssertEqual(tasks[0].agents, [ProjectAgent(id: "raynor", status: "working")])
        XCTAssertEqual(tasks[0].activityLevel, 0.413, accuracy: 0.0001)
        XCTAssertEqual(tasks.map(\.statusKind), [.onTrack, .blocked])
    }

    // MARK: - Statuses added later

    /// An older app has to survive a status that a newer server introduces.
    func testAnUnknownStatusStillDecodes() throws {
        let project = try decodeSample(replacing: "\"needs_input\"", with: "\"on_holiday\"").projects[1]

        XCTAssertEqual(project.status, "on_holiday")
        XCTAssertEqual(project.statusKind, .unknown)
    }

    // MARK: - Totals

    func testDecodesTotals() throws {
        let totals = try decodeSample().totals

        XCTAssertEqual(totals, PortfolioTotals(
            projects: 2,
            agentsActive: 3,
            tasksTodo: 7,
            tasksInProgress: 2,
            blocked: 1,
            needsInput: 1,
            completionPercent: 13
        ))
    }
}
