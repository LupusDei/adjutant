import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { projectAt } from "../../src/services/project-folders.js";

let root: string;
const at = (...parts: string[]) => join(root, ...parts);
const project = (...parts: string[]) => ({ name: parts.join("/"), path: at(...parts) });

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" });
}

/** A repository with one worktree beside it and one inside it, made by git itself. */
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "project-folders-")));
  mkdirSync(at("shop"));
  git(at("shop"), "init", "-q");
  git(at("shop"), "commit", "-q", "--allow-empty", "-m", "first");
  git(at("shop"), "worktree", "add", "-q", "../shop-redesign");
  git(at("shop"), "worktree", "add", "-q", ".claude/worktrees/checkout");
  mkdirSync(at("shop-redesign", "web"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("projectAt", () => {
  it("should find the project whose folder it is, or that contains it", () => {
    expect(projectAt(at("shop"), [project("shop")])?.name).toBe("shop");
    expect(projectAt(at("shop", "src", "cart"), [project("shop")])?.name).toBe("shop");
  });

  it("should pick the innermost project when one contains the other", () => {
    const projects = [{ name: "all", path: root }, project("shop")];

    expect(projectAt(at("shop", "src"), projects)?.name).toBe("shop");
    expect(projectAt(at("notes"), projects)?.name).toBe("all");
  });

  it("should not mistake a project for one whose name starts the same", () => {
    expect(projectAt(at("shop-notes"), [project("shop")])).toBeUndefined();
  });

  it("should find the project of a git worktree, wherever that is", () => {
    const projects = [{ name: "all", path: root }, project("shop")];

    expect(projectAt(at("shop-redesign"), projects)?.name).toBe("shop");
    expect(projectAt(at("shop-redesign", "web"), projects)?.name).toBe("shop");
    expect(projectAt(at("shop", ".claude", "worktrees", "checkout"), projects)?.name).toBe("shop");
  });

  it("should prefer a worktree that is a project of its own", () => {
    expect(projectAt(at("shop-redesign", "web"), [project("shop"), project("shop-redesign")])?.name).toBe(
      "shop-redesign",
    );
  });

  it("should understand worktrees that point to their checkout with a relative path", () => {
    mkdirSync(at("shop-relative"));
    writeFileSync(at("shop-relative", ".git"), "gitdir: ../shop/.git/worktrees/shop-relative\n");

    expect(projectAt(at("shop-relative"), [project("shop")])?.name).toBe("shop");
  });

  it("should come to an end when two folders claim to be worktrees of each other", () => {
    for (const [one, other] of [["a", "b"], ["b", "a"]] as const) {
      mkdirSync(at(one));
      writeFileSync(at(one, ".git"), `gitdir: ${at(other)}/.git/worktrees/${one}\n`);
    }

    expect(projectAt(at("a"), [project("shop")])).toBeUndefined();
  });

  it("should find nothing when there are no projects or the folder doesn't exist", () => {
    const none: { path: string }[] = [];

    expect(projectAt(at("shop"), none)).toBeUndefined();
    expect(projectAt("/nowhere/at/all", [project("shop")])).toBeUndefined();
  });
});
