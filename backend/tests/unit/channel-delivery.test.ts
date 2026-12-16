/**
 * Tests for channel → agent delivery.
 *
 * A channel post must reach each AGENT member's Claude sessions (like a DM),
 * excluding the sender and the human operator, and be tagged so the agent
 * knows it is a channel message and how to reply (to the room via conversationId).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const notify = vi.fn((_agentId: string, _text: string) => 1);

vi.mock("../../src/services/claude-session-service.js", () => ({
  getClaudeSessionService: () => ({ notify }),
}));

import {
  deliverChannelPostToAgents,
  formatChannelInjection,
} from "../../src/services/channel-delivery.js";

interface Member { conversationId: string; memberId: string; memberKind: "user" | "agent"; role: string }

function fakeStore(members: Member[], title: string | null = "ops") {
  return {
    getMembers: (_id: string) => members,
    getConversation: (_id: string) => ({ id: _id, kind: "channel" as const, title, archived: false, createdAt: "", updatedAt: "" }),
  } as unknown as import("../../src/services/conversation-store.js").ConversationStore;
}

const mk = (memberId: string, memberKind: "user" | "agent"): Member => ({
  conversationId: "chan-1",
  memberId,
  memberKind,
  role: "member",
});

beforeEach(() => {
  notify.mockClear();
});

describe("deliverChannelPostToAgents", () => {
  it("passes the post to every agent member except the sender and the operator", () => {
    const store = fakeStore([mk("user", "user"), mk("raynor", "agent"), mk("kerrigan", "agent")]);

    const delivered = deliverChannelPostToAgents(store, {
      channelId: "chan-1",
      senderId: "raynor",
      body: "rally point set",
    });

    // raynor (sender) and user (operator) excluded; only kerrigan gets it.
    expect(delivered).toEqual(["kerrigan"]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toBe("kerrigan");
  });

  it("tags the injected text as a CHANNEL message with conversationId reply guidance", () => {
    const store = fakeStore([mk("user", "user"), mk("raynor", "agent")]);

    deliverChannelPostToAgents(store, { channelId: "chan-1", senderId: "user", body: "standup now" });

    expect(notify).toHaveBeenCalledTimes(1);
    const injected = notify.mock.calls[0]?.[1] ?? "";
    expect(injected).toContain("[CHANNEL #ops");
    expect(injected).toContain("from user");
    expect(injected).toContain("standup now");
    expect(injected).toContain('conversationId="chan-1"');
    expect(injected.toLowerCase()).toContain("not a dm");
  });

  it("delivers to all agent members when the operator posts", () => {
    const store = fakeStore([mk("user", "user"), mk("raynor", "agent"), mk("kerrigan", "agent")]);

    const delivered = deliverChannelPostToAgents(store, { channelId: "chan-1", senderId: "user", body: "hi" });

    expect(delivered.sort()).toEqual(["kerrigan", "raynor"]);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("returns empty (no throw) when the channel has no members", () => {
    const store = fakeStore([]);
    expect(deliverChannelPostToAgents(store, { channelId: "chan-1", senderId: "user", body: "x" })).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("formatChannelInjection", () => {
  it("includes channel title, sender, body, and room-reply instructions", () => {
    const text = formatChannelInjection({
      channelTitle: "ops",
      channelId: "chan-1",
      senderId: "raynor",
      body: "deploy done",
      memberIds: ["user", "raynor", "kerrigan"],
    });
    expect(text).toContain("#ops");
    expect(text).toContain("from raynor");
    expect(text).toContain("deploy done");
    expect(text).toContain('conversationId="chan-1"');
    expect(text).toContain("kerrigan");
  });
});
