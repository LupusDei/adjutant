import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("child_process", () => ({ execSync: vi.fn() }));

import { execSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

import { MCP_SERVER_ENTRY } from "../../../cli/lib/mcp-config.js";
import { updatePlugin } from "../../../cli/lib/plugin.js";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Answer each `claude …` command with the output Claude Code 2.1 prints, or let it fail. */
function claudeAnswers(answers: Record<string, string | Error>): void {
  vi.mocked(execSync).mockImplementation((command) => {
    const answer = answers[command.replace(/^claude plugin /, "")];
    if (answer === undefined) throw new Error(`unexpected command: ${command}`);
    if (answer instanceof Error) throw answer;
    return answer;
  });
}

const REFRESHED = "✔ Successfully updated marketplace: adjutant-agent\n";

describe("updatePlugin", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should fetch the current plugin when an older one is installed", () => {
    claudeAnswers({
      "marketplace update adjutant-agent": REFRESHED,
      "update adjutant-agent@adjutant-agent":
        '✔ Plugin "adjutant-agent" updated from 2c127da3020e to ada26c6dc82b for scope user. Restart to apply changes.\n',
    });

    expect(updatePlugin()).toMatchObject({ status: "created" });
    expect(vi.mocked(execSync).mock.calls.map(([command]) => command)).toEqual([
      "claude plugin marketplace update adjutant-agent",
      "claude plugin update adjutant-agent@adjutant-agent",
    ]);
  });

  it("should report that nothing changed when the plugin is current", () => {
    claudeAnswers({
      "marketplace update adjutant-agent": REFRESHED,
      "update adjutant-agent@adjutant-agent": "✔ adjutant-agent is already at the latest version (ada26c6dc82b).\n",
    });

    expect(updatePlugin()).toMatchObject({ status: "pass", message: "up to date" });
  });

  it("should fail when the repo can't be reached, because the plugin would stay old", () => {
    claudeAnswers({ "marketplace update adjutant-agent": new Error("timed out") });

    expect(updatePlugin()).toMatchObject({ status: "fail" });
  });
});

// The repository itself is the plugin: Claude Code reads these files when it installs it.
describe("the plugin", () => {
  it("should connect the same way as a project that ran `adjutant init`", () => {
    const { mcpServers } = JSON.parse(readFileSync(join(REPO, ".mcp.json"), "utf-8")) as {
      mcpServers: Record<string, unknown>;
    };

    // Only the address differs: the plugin's can be moved with ADJUTANT_URL, to try a sandbox.
    expect(mcpServers).toEqual({
      adjutant: { ...MCP_SERVER_ENTRY, url: "${ADJUTANT_URL:-http://127.0.0.1:4201}/mcp" },
    });
  });

  it("should only list skills that exist", () => {
    const marketplace = JSON.parse(readFileSync(join(REPO, ".claude-plugin", "marketplace.json"), "utf-8")) as {
      plugins: { skills: string[] }[];
    };
    const skills = marketplace.plugins.flatMap((plugin) => plugin.skills);

    expect(skills.length).toBeGreaterThan(0);
    expect(skills.filter((skill) => !existsSync(join(REPO, skill, "SKILL.md")))).toEqual([]);
  });
});
