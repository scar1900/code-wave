import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const PLANS_DIR_NAME = ".plans";

export function resolveProjectPlansDir(projectPath: string): string {
  return join(projectPath, PLANS_DIR_NAME);
}

/**
 * Scan .plans/local/ for the most recently modified .md file and return
 * its local:// URL. Returns null when no plan files exist.
 *
 * When sinceMs > 0, only plan files modified after that timestamp are
 * considered. This isolates plan discovery to the current session so
 * stale plan files from a previous session don't leak into a new one.
 */
export function resolveActivePlanFilePath(
  projectPath: string,
  sinceMs = 0,
): string | null {
  const plansDir = join(projectPath, ".plans", "local");
  let entries: string[];
  try {
    entries = readdirSync(plansDir);
  } catch {
    return null;
  }

  const mdFiles = entries
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      try {
        return { name, mtime: statSync(join(plansDir, name)).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((entry): entry is { name: string; mtime: number } => entry !== null)
    .filter((entry) => entry.mtime > sinceMs)
    .sort((a, b) => b.mtime - a.mtime);

  if (mdFiles.length === 0) return null;
  return `local://${mdFiles[0].name}`;
}
