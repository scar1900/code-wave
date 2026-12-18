import { describe, expect, it } from "vitest";
import {
  buildProjectGitDiffArgs,
  effectiveGitDiffPath,
  parseProjectGitDiff,
} from "./project-git-diff";

describe("project Git diff", () => {
  it("builds the exact argument array", () => {
    expect(buildProjectGitDiffArgs("/tmp/project with spaces")).toEqual([
      "-C", "/tmp/project with spaces", "diff",
      "--no-ext-diff", "--no-color", "HEAD",
    ]);
  });

  it("tracks line numbers across multiple hunks", () => {
    const result = parseProjectGitDiff([
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts", "+++ b/src/a.ts",
      "@@ -2,3 +2,4 @@", " keep", "-old", "+new", "+extra", " tail",
      "@@ -20,2 +21,2 @@", "-before", "+after", " stable",
    ].join("\n"), "main");

    expect(result).toMatchObject({
      branch: "main", additions: 3, deletions: 2,
      files: [{ status: "modified", additions: 3, deletions: 2 }],
    });
    expect(result.files[0].hunks[0].lines).toEqual([
      { kind: "context", content: "keep", oldLine: 2, newLine: 2 },
      { kind: "deletion", content: "old", oldLine: 3, newLine: null },
      { kind: "addition", content: "new", oldLine: null, newLine: 3 },
      { kind: "addition", content: "extra", oldLine: null, newLine: 4 },
      { kind: "context", content: "tail", oldLine: 4, newLine: 5 },
    ]);
  });

  it("parses add/delete/rename and no-newline metadata", () => {
    const result = parseProjectGitDiff([
      "diff --git a/new.txt b/new.txt", "new file mode 100644",
      "--- /dev/null", "+++ b/new.txt", "@@ -0,0 +1 @@", "+new",
      "\\ No newline at end of file",
      "diff --git a/old.txt b/old.txt", "deleted file mode 100644",
      "--- a/old.txt", "+++ /dev/null", "@@ -1 +0,0 @@", "-old",
      "diff --git a/src/old.ts b/src/new.ts", "similarity index 100%",
      "rename from src/old.ts", "rename to src/new.ts",
    ].join("\n"), null);

    expect(result.files.map((file) => file.status)).toEqual([
      "added", "deleted", "renamed",
    ]);
    expect(result.files[0].hunks[0].lines[1].kind).toBe("meta");
    expect(effectiveGitDiffPath(result.files[2])).toBe("src/new.ts");
  });

  it("parses Git-quoted paths with quotes, backslashes and non-ASCII bytes", () => {
    // Simulates `git diff HEAD` output when core.quotePath quotes paths that
    // contain unusual characters. Without quoted-path support these files are
    // silently dropped, which is the root cause of the inspector showing fewer
    // files than git status reports.
    const result = parseProjectGitDiff([
      'diff --git "a/file\\"quoted.ts" "b/file\\"quoted.ts"',
      '--- "a/file\\"quoted.ts"', '+++ "b/file\\"quoted.ts"',
      "@@ -1 +1 @@", "-old", "+new",
      'diff --git "a/file\\\\backslash.ts" "b/file\\\\backslash.ts"',
      '--- "a/file\\\\backslash.ts"', '+++ "b/file\\\\backslash.ts"',
      "@@ -1 +1 @@", "-old", "+new",
      'diff --git "a/\\344\\270\\255\\346\\226\\207\\346\\226\\207\\344\\273\\266.ts" "b/\\344\\270\\255\\346\\226\\207\\346\\226\\207\\344\\273\\266.ts"',
      '--- "a/\\344\\270\\255\\346\\226\\207\\346\\226\\207\\344\\273\\266.ts"',
      '+++ "b/\\344\\270\\255\\346\\226\\207\\346\\226\\207\\344\\273\\266.ts"',
      "@@ -1 +1 @@", "-old", "+new",
      "diff --git a/normal.ts b/normal.ts",
      "--- a/normal.ts", "+++ b/normal.ts",
      "@@ -1 +1 @@", "-old", "+new",
    ].join("\n"), "main");

    expect(result.files).toHaveLength(4);
    expect(result.files.map((f) => effectiveGitDiffPath(f))).toEqual([
      'file"quoted.ts',
      "file\\backslash.ts",
      "中文文件.ts",
      "normal.ts",
    ]);
  });

  it("parses unquoted paths that contain spaces", () => {
    const result = parseProjectGitDiff([
      "diff --git a/file with spaces.ts b/file with spaces.ts",
      "--- a/file with spaces.ts", "+++ b/file with spaces.ts",
      "@@ -1 +1 @@", "-old", "+new",
    ].join("\n"), null);

    expect(result.files).toHaveLength(1);
    expect(effectiveGitDiffPath(result.files[0])).toBe("file with spaces.ts");
  });
});
