/** Which project a folder on this machine belongs to. */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** The main checkout of a git worktree. In a worktree, `.git` is a file that points there. */
function mainCheckout(worktree: string): string | undefined {
  try {
    const link = readFileSync(join(worktree, ".git"), "utf-8");
    const checkout = /^gitdir: (.+)\/\.git\/worktrees\/[^/]+$/m.exec(link)?.[1];
    return checkout === undefined ? undefined : resolve(worktree, checkout);
  } catch {
    return undefined;
  }
}

/**
 * The innermost project that contains a folder. A git worktree belongs to the project of its
 * main checkout, even when it lives somewhere else.
 */
export function projectAt<P extends { path: string }>(folder: string, projects: readonly P[]): P | undefined {
  const byPath = new Map(projects.map((project) => [project.path, project]));
  let inWorktree = false;
  let current = folder;
  for (;;) {
    const project = byPath.get(current);
    if (project) return project;

    const checkout = inWorktree ? undefined : mainCheckout(current);
    if (checkout !== undefined) inWorktree = true;

    const next = checkout ?? dirname(current);
    if (next === current) return undefined;
    current = next;
  }
}
