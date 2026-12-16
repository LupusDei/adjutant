import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";

import { createMemoryStore } from "../../src/services/adjutant/memory-store.js";
import { runMigrations } from "../../src/services/database.js";
import { createMessageStore } from "../../src/services/message-store.js";
import { createPersonaService, type PersonaService } from "../../src/services/persona-service.js";
import { createSessionLaunchStore } from "../../src/services/session-launch-store.js";
import { diagnose } from "../../src/services/session-launcher.js";
import { createSessionPersonas, type SessionPersonas } from "../../src/services/session-personas.js";

const TRAITS = { architecture_focus: 17, product_design: 0, uiux_focus: 0, qa_scalability: 3, qa_correctness: 2, testing_unit: 9, testing_acceptance: 15, modular_architecture: 15, business_objectives: 5, technical_depth: 16, code_review: 16, documentation: 2 };

let db: Database.Database;
let personaService: PersonaService;
let personas: SessionPersonas;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
  personaService = createPersonaService(db);
  personas = createSessionPersonas({
    store: createSessionLaunchStore(db),
    personas: personaService,
    memoryStore: createMemoryStore(db),
    messageStore: createMessageStore(db),
    sessions: () => undefined,
  });
});

describe("the name a persona goes by", () => {
  it("is its callsign, when it has one", () => {
    const kerrigan = personaService.createPersona({ name: "Queen of Blades", description: "", traits: TRAITS });
    personaService.linkCallsignPersona("kerrigan", kerrigan.id);
    expect(personas.agentNameFor(kerrigan)).toBe("kerrigan");
    expect(personaService.getPersonaByCallsign("queen-of-blades")).toBeNull();
  });

  it("is made from its name the first time, and stays that", () => {
    const bob = personaService.createPersona({ name: "Uncle Bob", description: "", traits: TRAITS });
    expect(personas.agentNameFor(bob)).toBe("uncle-bob");
    expect(personas.agentNameFor(bob)).toBe("uncle-bob");
    expect(personas.personaOf("uncle-bob")?.id).toBe(bob.id);
  });

  it("doesn't take a callsign that another persona has", () => {
    const other = personaService.createPersona({ name: "Someone Else", description: "", traits: TRAITS });
    personaService.linkCallsignPersona("nick", other.id);
    const nick = personaService.createPersona({ name: "Nick", description: "", traits: TRAITS });
    expect(personas.agentNameFor(nick)).toBe("nick-2");
  });
});

describe("what a session is told", () => {
  it("is nothing for a name without a persona", () => {
    expect(personas.context("corner-shop-7f3a")).toBeUndefined();
  });

  it("stays below what Claude Code shows in full", () => {
    const bob = personaService.createPersona({ name: "Uncle Bob", description: "A deep architect", traits: TRAITS });
    const memories = createMemoryStore(db);
    for (let i = 0; i < 40; i++) {
      memories.insertLearning({ category: "technical", topic: `t${i}`, content: "x".repeat(400), sourceType: "agent", sourceRef: personas.agentNameFor(bob) });
    }
    const text = personas.context("uncle-bob")!;
    expect(text).toContain("# Agent Persona: Uncle Bob");
    expect(text.length).toBeLessThan(10_000);
  });
});

describe("why a session didn't report", () => {
  it("tells the questions Claude Code asks once apart", () => {
    expect(diagnose("Enable Remote Control? (y/n)", false)).toBe("remote_control_prompt");
    expect(diagnose(" Do you trust the files in this folder?\n ❯ 1. Yes, proceed", false)).toBe("folder_trust");
    expect(diagnose("Trust /Users/dev/code/shop? [y/N]", false)).toBe("folder_trust");
    expect(diagnose("WARNING: Claude Code running in Bypass Permissions mode", false)).toBe("bypass_prompt");
    expect(diagnose("Select login method:", false)).toBe("logged_out");
    expect(diagnose("", true)).toBe("exited");
    expect(diagnose("╭─ Claude Code ─╮", false)).toBe("no_report");
  });
});
