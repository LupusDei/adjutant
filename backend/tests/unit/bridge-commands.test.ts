/**
 * Tests for the avatar command write-paths (adj-202.4.2 / .4.3 / .4.4).
 *
 * Each reuses the REAL service the corresponding MCP tool uses (no second
 * impl): answer_question → question-service, create_task
 * → task-service. Issued actions are attributed to the coordinator
 * ("adjutant"). Collaborators are mocked here.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetProject = vi.fn();
vi.mock("../../src/services/projects-service.js", () => ({
  getProject: (...args: unknown[]) => mockGetProject(...args),
}));

vi.mock("../../src/utils/logger.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
  logDebug: vi.fn(),
}));

import {
  answerQuestionViaBridge,
  createTaskViaBridge,
  storeMemoryViaBridge,
  reinforceMemoryViaBridge,
  recordCorrectionViaBridge,
  BRIDGE_MEMORY_SOURCE_TYPE,
  BRIDGE_MEMORY_SOURCE_REF,
} from "../../src/services/bridge-commands.js";
import type { Task } from "../../src/types/tasks.js";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("answerQuestionViaBridge", () => {
  it("answers via the question-service, attributed to the coordinator", async () => {
    const answerQuestion = vi.fn().mockResolvedValue({ id: "q1", status: "answered" });
    const res = await answerQuestionViaBridge({ answerQuestion }, { questionId: "q1", chosenOption: "Redis" });

    expect(answerQuestion).toHaveBeenCalledWith("q1", { answeredBy: "adjutant", chosenOption: "Redis" });
    expect(res).toEqual({ questionId: "q1", status: "answered" });
  });

  it("passes an answerBody through when given", async () => {
    const answerQuestion = vi.fn().mockResolvedValue({ id: "q2", status: "answered" });
    await answerQuestionViaBridge({ answerQuestion }, { questionId: "q2", answerBody: "go with SQLite" });
    expect(answerQuestion).toHaveBeenCalledWith("q2", { answeredBy: "adjutant", answerBody: "go with SQLite" });
  });

  it("propagates a service error (e.g. unknown question id)", async () => {
    const answerQuestion = vi.fn().mockRejectedValue(new Error("Question not found: qX"));
    await expect(
      answerQuestionViaBridge({ answerQuestion }, { questionId: "qX", answerBody: "x" }),
    ).rejects.toThrow(/not found/);
  });
});

describe("createTaskViaBridge", () => {
  const task = { id: "T-9", title: "Fix login", projectId: "uuid-1" } as Task;

  it("files the task in the named project, attributed to the coordinator", () => {
    mockGetProject.mockReturnValue({ success: true, data: { id: "uuid-1", name: "adjutant", path: "/proj" } });
    const createTask = vi.fn().mockReturnValue(task);

    const res = createTaskViaBridge(
      { createTask },
      { title: "Fix login", description: "users locked out", priority: "high", projectId: "uuid-1" },
    );

    expect(mockGetProject).toHaveBeenCalledWith("uuid-1");
    expect(createTask).toHaveBeenCalledWith(
      { projectId: "uuid-1", title: "Fix login", description: "users locked out", priority: "high" },
      "adjutant",
    );
    expect(res).toEqual({ taskId: "T-9", title: "Fix login", projectId: "uuid-1" });
  });

  it("defaults to the 'adjutant' project, resolving its name to an id", () => {
    mockGetProject.mockReturnValue({ success: true, data: { id: "uuid-adj", name: "adjutant", path: "/adj" } });
    const createTask = vi.fn().mockReturnValue(task);

    createTaskViaBridge({ createTask }, { title: "Write the runbook" });

    expect(mockGetProject).toHaveBeenCalledWith("adjutant");
    expect(createTask).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "uuid-adj", title: "Write the runbook" }),
      "adjutant",
    );
  });

  it("throws, without creating anything, when the target project cannot be resolved", () => {
    mockGetProject.mockReturnValue({ success: false, data: null });
    const createTask = vi.fn();

    expect(() => createTaskViaBridge({ createTask }, { title: "x", projectId: "missing" })).toThrow(/not found/i);
    expect(createTask).not.toHaveBeenCalled();
  });
});

describe("storeMemoryViaBridge (adj-202.6.1)", () => {
  it("persists a learning via the real store, attributed to the Bridge", () => {
    const insertLearning = vi.fn((l) => ({ id: 21, ...l }));
    const res = storeMemoryViaBridge(
      { insertLearning },
      { content: "Commander prefers terse status updates", category: "coordination", topic: "tone", confidence: 0.9 },
    );

    expect(insertLearning).toHaveBeenCalledWith({
      content: "Commander prefers terse status updates",
      category: "coordination",
      topic: "tone",
      sourceType: BRIDGE_MEMORY_SOURCE_TYPE,
      sourceRef: BRIDGE_MEMORY_SOURCE_REF,
      confidence: 0.9,
    });
    expect(res).toEqual({ id: 21, category: "coordination", topic: "tone" });
  });

  it("omits confidence so the store applies its default when none is given", () => {
    const insertLearning = vi.fn((l) => ({ id: 1, ...l }));
    storeMemoryViaBridge({ insertLearning }, { content: "c", category: "project", topic: "t" });

    const arg = insertLearning.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg).not.toHaveProperty("confidence");
  });
});

describe("reinforceMemoryViaBridge (adj-202.6.1)", () => {
  it("reinforces an existing learning and returns its new confidence/count", () => {
    const reinforceLearning = vi.fn();
    const getLearning = vi
      .fn()
      .mockReturnValueOnce({ id: 5, confidence: 0.5, reinforcementCount: 1 }) // before
      .mockReturnValueOnce({ id: 5, confidence: 0.55, reinforcementCount: 2 }); // after
    const res = reinforceMemoryViaBridge({ reinforceLearning, getLearning }, { id: 5 });

    expect(reinforceLearning).toHaveBeenCalledWith(5);
    expect(res).toEqual({ id: 5, reinforced: true, confidence: 0.55, reinforcementCount: 2 });
  });

  it("reports reinforced:false and never touches the store for a missing id", () => {
    const reinforceLearning = vi.fn();
    const getLearning = vi.fn().mockReturnValue(null);
    const res = reinforceMemoryViaBridge({ reinforceLearning, getLearning }, { id: 999 });

    expect(res).toEqual({ id: 999, reinforced: false });
    expect(reinforceLearning).not.toHaveBeenCalled();
  });
});

describe("recordCorrectionViaBridge (adj-202.6.1)", () => {
  it("creates a new correction when none matches, folding context into the description", () => {
    const findSimilarCorrection = vi.fn().mockReturnValue(null);
    const incrementRecurrence = vi.fn();
    const insertCorrection = vi.fn((c) => ({ id: 8, ...c }));
    const res = recordCorrectionViaBridge(
      { findSimilarCorrection, incrementRecurrence, insertCorrection },
      { correctionType: "wrong_assumption", wrongPattern: "deploy Fridays", rightPattern: "never Fridays", context: "outage" },
    );

    expect(insertCorrection).toHaveBeenCalledWith({
      correctionType: "wrong_assumption",
      pattern: "deploy Fridays",
      description: "never Fridays. Context: outage",
    });
    expect(incrementRecurrence).not.toHaveBeenCalled();
    expect(res).toEqual({ id: 8, isNew: true });
  });

  it("reinforces (dedups) an existing matching correction instead of inserting", () => {
    const findSimilarCorrection = vi.fn().mockReturnValue({ id: 3 });
    const incrementRecurrence = vi.fn();
    const insertCorrection = vi.fn();
    const res = recordCorrectionViaBridge(
      { findSimilarCorrection, incrementRecurrence, insertCorrection },
      { correctionType: "wrong_approach", wrongPattern: "raw SQL", rightPattern: "use the service" },
    );

    expect(incrementRecurrence).toHaveBeenCalledWith(3);
    expect(insertCorrection).not.toHaveBeenCalled();
    expect(res).toEqual({ id: 3, isNew: false });
  });
});
