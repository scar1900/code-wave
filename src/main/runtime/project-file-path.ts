import type { Stats } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

export type ProjectFilePathResult =
  | { ok: true; absolutePath: string }
  | { ok: false; reason: "invalid-path" | "missing-file" | "directory" | "outside-project" | "permission-or-read-failure"; detail: string };

/**
 * Validate a project-relative file path and resolve it to its real absolute path.
 *
 * Replicates the path-validation steps previously inlined in
 * ProjectTextFileReader.read(): non-empty checks, containment on the unresolved
 * path (resolve, not realpath, to avoid macOS /var→/private/var mismatch),
 * symlink resolution, a second containment check against the real project root,
 * and a regular-file stat check. The returned absolutePath is the realpath of
 * the target, safe to hand to filesystem APIs.
 */
export async function resolveProjectFilePath(
  projectPath: string,
  filePath: string,
): Promise<ProjectFilePathResult> {
  if (!projectPath || projectPath.trim().length === 0) {
    return { ok: false, reason: "invalid-path", detail: "No project path" };
  }
  if (!filePath || filePath.trim().length === 0) {
    return { ok: false, reason: "invalid-path", detail: "No file path" };
  }

  // Resolve project root (use resolve, not realpath, to avoid macOS /var→/private/var mismatch)
  const realRoot = resolve(projectPath);

  // Resolve absolute target
  const absoluteTarget = isAbsolute(filePath) ? filePath : resolve(realRoot, filePath);

  // Check containment on unresolved path (catches ../ attacks on non-existent files)
  const relBeforeResolve = relative(realRoot, absoluteTarget);
  if (relBeforeResolve.startsWith("..") || isAbsolute(relBeforeResolve)) {
    return { ok: false, reason: "outside-project", detail: `Path escapes project: ${filePath}` };
  }

  // Resolve real target path (handles symlinks)
  let realTarget: string;
  try {
    realTarget = await realpath(absoluteTarget);
  } catch (err: unknown) {
    const message = err instanceof Error ? (err as NodeJS.ErrnoException).code ?? err.message : String(err);
    if (message === "ENOENT" || message === "ENOTDIR") {
      return { ok: false, reason: "missing-file", detail: `File not found: ${filePath}` };
    }
    return { ok: false, reason: "permission-or-read-failure", detail: String(err) };
  }

  // Second containment check after symlink resolution
  const realProjectRoot = await realpath(projectPath);
  const relAfterReal = relative(realProjectRoot, realTarget);
  if (relAfterReal.startsWith("..") || isAbsolute(relAfterReal)) {
    return { ok: false, reason: "outside-project", detail: `Path escapes project: ${filePath}` };
  }

  // Check it's a regular file
  let fileStat: Stats;
  try {
    fileStat = await stat(realTarget);
  } catch {
    return { ok: false, reason: "missing-file", detail: `Cannot stat: ${filePath}` };
  }

  if (fileStat.isDirectory()) {
    return { ok: false, reason: "directory", detail: `Is a directory: ${filePath}` };
  }

  if (!fileStat.isFile()) {
    return { ok: false, reason: "permission-or-read-failure", detail: `Not a regular file: ${filePath}` };
  }

  return { ok: true, absolutePath: realTarget };
}
