import type { GitDiffFile, GitDiffHunk, ProjectGitDiff } from "@shared/contracts/ipc";

export function buildProjectGitDiffArgs(projectPath: string): string[] {
  return ["-C", projectPath, "diff", "--no-ext-diff", "--no-color", "HEAD"];
}

/**
 * Decode a Git C-style quoted path segment back to a UTF-8 string.
 * Git quotes paths when they contain non-ASCII bytes, quotes, backslashes, or
 * other unusual characters, using escapes such as \", \\, and octal \\NNN.
 */
function unquoteGitPath(quoted: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < quoted.length; i++) {
    const ch = quoted[i];
    if (ch === "\\" && i + 1 < quoted.length) {
      const next = quoted[i + 1];
      if (next === '"') {
        bytes.push(0x22);
        i++;
      } else if (next === "\\") {
        bytes.push(0x5c);
        i++;
      } else if (next === "n") {
        bytes.push(0x0a);
        i++;
      } else if (next === "t") {
        bytes.push(0x09);
        i++;
      } else if (next === "r") {
        bytes.push(0x0d);
        i++;
      } else if (/[0-7]/.test(next)) {
        let oct = "";
        let j = i + 1;
        while (j < quoted.length && /[0-7]/.test(quoted[j]) && oct.length < 3) {
          oct += quoted[j];
          j++;
        }
        if (oct.length > 0) {
          bytes.push(parseInt(oct, 8));
          i = j - 1;
        } else {
          bytes.push(ch.charCodeAt(0));
        }
      } else {
        bytes.push(ch.charCodeAt(0));
      }
    } else {
      bytes.push(ch.charCodeAt(0));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/**
 * Parse the `diff --git <old> <new>` header.
 * Handles unquoted paths (`a/X b/Y`) and Git-quoted paths (`"a/X" "b/Y"`),
 * including mixed quoting and paths that contain spaces.
 */
function parseDiffGitHeader(line: string): { oldPath: string; newPath: string } | null {
  const prefix = "diff --git ";
  if (!line.startsWith(prefix)) return null;
  const args = line.slice(prefix.length);

  // Both quoted
  let m = args.match(/^"a\/((?:[^"\\]|\\.)*?)" "b\/((?:[^"\\]|\\.)*?)"$/);
  if (m) return { oldPath: unquoteGitPath(m[1]), newPath: unquoteGitPath(m[2]) };

  // Old quoted, new unquoted
  m = args.match(/^"a\/((?:[^"\\]|\\.)*?)" b\/(.+)$/);
  if (m) return { oldPath: unquoteGitPath(m[1]), newPath: m[2] };

  // Old unquoted, new quoted
  m = args.match(/^a\/(.+?) "b\/((?:[^"\\]|\\.)*?)"$/);
  if (m) return { oldPath: m[1], newPath: unquoteGitPath(m[2]) };

  // Both unquoted (spaces in paths are preserved because ` b/` is the delimiter)
  m = args.match(/^a\/(.+?) b\/(.+)$/);
  if (m) return { oldPath: m[1], newPath: m[2] };

  return null;
}

export function parseProjectGitDiff(raw: string, branch: string | null): ProjectGitDiff {
  const files: GitDiffFile[] = [];
  let additions = 0;
  let deletions = 0;

  const blocks = raw.split(/^diff --git /m);

  for (const block of blocks) {
    if (!block.trim()) continue;
    const fullBlock = "diff --git " + block;

    // Parse file header
    const header = parseDiffGitHeader(fullBlock.split("\n")[0] ?? "");
    if (!header) continue;

    let oldPath: string | null = header.oldPath;
    let newPath: string | null = header.newPath;
    if (oldPath === "/dev/null") oldPath = null;
    if (newPath === "/dev/null") newPath = null;

    let status: GitDiffFile["status"] = "modified";
    if (fullBlock.includes("new file mode")) status = "added";
    else if (fullBlock.includes("deleted file mode")) status = "deleted";
    else if (fullBlock.includes("rename from ") && fullBlock.includes("rename to ")) status = "renamed";

    // Parse hunks
    const hunks: GitDiffHunk[] = [];
    let fileAdditions = 0;
    let fileDeletions = 0;

    const lines = fullBlock.split("\n");

    let currentHunk: GitDiffHunk | null = null;
    let oldLine = 0;
    let newLine = 0;

    for (const line of lines) {
      // Check for hunk header
      const hunkHeaderMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (hunkHeaderMatch) {
        if (currentHunk) hunks.push(currentHunk);
        oldLine = parseInt(hunkHeaderMatch[1], 10);
        newLine = parseInt(hunkHeaderMatch[2], 10);
        currentHunk = {
          header: line,
          oldStart: oldLine,
          newStart: newLine,
          lines: [],
        };
        continue;
      }

      if (!currentHunk) continue;

      if (line === "\\ No newline at end of file") {
        currentHunk.lines.push({
          kind: "meta",
          content: line,
          oldLine: null,
          newLine: null,
        });
        continue;
      }

      if (line.startsWith(" ") || line === "") {
        // Context line
        currentHunk.lines.push({
          kind: "context",
          content: line.startsWith(" ") ? line.slice(1) : line,
          oldLine: oldLine++,
          newLine: newLine++,
        });
      } else if (line.startsWith("-")) {
        currentHunk.lines.push({
          kind: "deletion",
          content: line.slice(1),
          oldLine: oldLine++,
          newLine: null,
        });
        fileDeletions++;
      } else if (line.startsWith("+")) {
        currentHunk.lines.push({
          kind: "addition",
          content: line.slice(1),
          oldLine: null,
          newLine: newLine++,
        });
        fileAdditions++;
      }
    }

    if (currentHunk) hunks.push(currentHunk);

    additions += fileAdditions;
    deletions += fileDeletions;

    files.push({
      oldPath,
      newPath,
      status,
      additions: fileAdditions,
      deletions: fileDeletions,
      hunks,
    });
  }

  return { branch, files, additions, deletions };
}

export function effectiveGitDiffPath(file: GitDiffFile): string | null {
  return file.newPath ?? file.oldPath;
}
