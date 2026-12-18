import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const SKIP_DIRS = new Set<string>([
  "node_modules",
  ".git",
  ".omp",
  "dist",
  ".next",
  "build",
  "__pycache__",
  ".cache",
]);

export async function listProjectFiles(projectPath: string): Promise<string[]> {
  const files: string[] = [];

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") && entry.name !== ".env") continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        files.push(relative(projectPath, fullPath));
      }
    }
  }

  await walk(projectPath);
  files.sort((a, b) => a.localeCompare(b));
  return files;
}
