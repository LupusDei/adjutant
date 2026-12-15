/**
 * Repo guard (adj-mtzot): the cheap check that would have caught this bug class in hours.
 *
 * BACKGROUND. The canonical repo's `main` was found carrying 6 commits from ANOTHER project's
 * feature branch, unpushed, while simultaneously sitting one commit BEHIND origin/main — which is
 * how a merged fix ran nowhere for a day. scripts/check-main-divergence.sh alarms when local
 * `main` is AHEAD of origin/main: main should only ever fast-forward, so anything ahead is
 * unpushed drift.
 *
 * This shells out against throwaway git repos, so it tests the real script, not a mock of it.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { execFileSync, execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(__dirname, "../../..");
const DIVERGENCE_SCRIPT = join(REPO_ROOT, "scripts/check-main-divergence.sh");

let workdir: string;

/** Run a script, returning exit code + combined output instead of throwing. */
function run(script: string, args: string[], cwd: string): { code: number; out: string } {
  try {
    const out = execFileSync("bash", [script, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

function git(cmd: string, cwd: string): string {
  return execSync(`git ${cmd}`, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** A bare "origin" plus a clone with one commit on main, wired together. */
function makeRepoPair(): { clone: string; origin: string } {
  const origin = join(workdir, "origin.git");
  const clone = join(workdir, "clone");
  execSync(`git init --bare -q --initial-branch=main "${origin}"`);
  execSync(`git init -q --initial-branch=main "${clone}"`);
  git(`config user.email test@example.com`, clone);
  git(`config user.name Test`, clone);
  writeFileSync(join(clone, "a.txt"), "one\n");
  git(`add .`, clone);
  git(`commit -qm "first"`, clone);
  git(`remote add origin "${origin}"`, clone);
  git(`push -q origin main`, clone);
  return { clone, origin };
}

beforeEach(() => {
  workdir = mkdtempSync(join(tmpdir(), "adj-guards-"));
});

afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

describe("check-main-divergence.sh (adj-mtzot step 3)", () => {
  it("should pass when local main matches origin/main", () => {
    const { clone } = makeRepoPair();

    const { code, out } = run(DIVERGENCE_SCRIPT, [], clone);

    expect(code).toBe(0);
    expect(out).toMatch(/ok|in sync|matches/i);
  });

  it("should ALARM (non-zero) when local main is AHEAD of origin/main, naming the commits", () => {
    const { clone } = makeRepoPair();
    writeFileSync(join(clone, "b.txt"), "unpushed\n");
    git(`add .`, clone);
    git(`commit -qm "feat(other-project): work that does not belong on main"`, clone);

    const { code, out } = run(DIVERGENCE_SCRIPT, [], clone);

    expect(code).not.toBe(0);
    // It must say WHAT is adrift, or the alarm is unactionable.
    expect(out).toContain("feat(other-project)");
    expect(out).toMatch(/ahead/i);
  });

  it("should stay silent when main is merely BEHIND (that is normal, not drift)", () => {
    const { clone, origin } = makeRepoPair();
    // Advance origin/main via a second clone, then fetch so the local ref knows it is behind.
    const other = join(workdir, "other");
    execSync(`git clone -q "${origin}" "${other}"`);
    git(`config user.email test@example.com`, other);
    git(`config user.name Test`, other);
    writeFileSync(join(other, "c.txt"), "remote work\n");
    git(`add .`, other);
    git(`commit -qm "second"`, other);
    git(`push -q origin main`, other);
    git(`fetch -q origin`, clone);

    const { code } = run(DIVERGENCE_SCRIPT, [], clone);

    expect(code).toBe(0);
  });

  it("should not block when there is no origin/main to compare against", () => {
    const clone = join(workdir, "solo");
    execSync(`git init -q --initial-branch=main "${clone}"`);
    git(`config user.email test@example.com`, clone);
    git(`config user.name Test`, clone);
    writeFileSync(join(clone, "a.txt"), "one\n");
    git(`add .`, clone);
    git(`commit -qm "first"`, clone);

    const { code } = run(DIVERGENCE_SCRIPT, [], clone);

    // An unusual setup must not fail every push in the repo.
    expect(code).toBe(0);
  });
});
