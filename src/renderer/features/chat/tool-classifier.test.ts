import { describe, expect, it } from "vitest";
import {
  classifyToolExecution,
  extractSubagentName,
  extractSubagentTaskName,
  summarizeToolCall,
  langFromPath,
} from "./tool-classifier";

describe("classifyToolExecution", () => {
  it("maps read with offset/limit to context-read with explicit line range", () => {
    const item = classifyToolExecution(
      "read",
      { filePath: "/tmp/a.ts", offset: 12, limit: 36 },
      "find the bug",
    );
    expect(item).toMatchObject({
      kind: "context-read",
      toolName: "read",
      filePath: "/tmp/a.ts",
      lineRange: "12-47",
      intent: "find the bug",
    });
  });

  it("maps read without offset to whole-file range", () => {
    const item = classifyToolExecution("read", { filePath: "/tmp/a.ts" }, undefined);
    expect(item).toMatchObject({
      kind: "context-read",
      filePath: "/tmp/a.ts",
      lineRange: "全文",
      intent: undefined,
    });
  });

  it("maps read path to context-read and parses trailing line selectors", () => {
    const item = classifyToolExecution("read", { path: "src/foo.ts:12-18" }, "inspect skill");
    expect(item).toMatchObject({
      kind: "context-read",
      toolName: "read",
      filePath: "src/foo.ts",
      lineRange: "12-18",
      intent: "inspect skill",
    });
  });

  it("keeps full skill URI when read path targets a skill asset", () => {
    const item = classifyToolExecution(
      "read",
      { path: "skill://superpowers:test-driven-development/SKILL.md" },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "context-read",
      toolName: "read",
      filePath: "skill://superpowers:test-driven-development/SKILL.md",
      lineRange: "全文",
    });
  });

  it("maps glob to context-read with pattern summary", () => {
    const item = classifyToolExecution("glob", { pattern: "src/**/*.ts" }, undefined);
    expect(item).toMatchObject({
      kind: "context-read",
      toolName: "glob",
      filePath: "src/**/*.ts",
      lineRange: "匹配项",
    });
  });

  it("maps grep to context-read with pattern summary", () => {
    const item = classifyToolExecution("grep", { pattern: "TODO" }, undefined);
    expect(item).toMatchObject({
      kind: "context-read",
      toolName: "grep",
      filePath: "TODO",
      lineRange: "匹配项",
    });
  });

  it("maps edit to file-change with before/after", () => {
    const item = classifyToolExecution(
      "edit",
      { filePath: "/tmp/a.ts", oldString: "a", newString: "b" },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: "/tmp/a.ts",
      before: "a",
      after: "b",
    });
  });

  it("maps write to file-change without before", () => {
    const item = classifyToolExecution(
      "write",
      { filePath: "/tmp/new.ts", content: "export const x = 1;" },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "write",
      operation: "added",
      filePath: "/tmp/new.ts",
      after: "export const x = 1;",
    });
    expect(item).not.toHaveProperty("before");
  });

  it("maps write with path field (SDK shape) to file-change", () => {
    const item = classifyToolExecution(
      "write",
      { path: "/tmp/new.ts", content: "export const x = 1;" },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "write",
      operation: "added",
      filePath: "/tmp/new.ts",
      after: "export const x = 1;",
    });
    expect(item).not.toHaveProperty("before");
  });

  it("maps edit replace mode (SDK shape) to file-change", () => {
    const item = classifyToolExecution(
      "edit",
      {
        path: "/tmp/a.ts",
        edits: [{ old_text: "a", new_text: "b" }],
      },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: "/tmp/a.ts",
      before: "a",
      after: "b",
    });
  });

  it("maps edit hashline mode (SDK shape) to file-change with inferred path", () => {
    const item = classifyToolExecution(
      "edit",
      { input: "[src/foo.ts#A1B2]\nSWAP 1:=1:\n+new line" },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: "src/foo.ts",
      after: "",
    });
  });

  it("maps edit patch mode (SDK shape) to file-change", () => {
    const item = classifyToolExecution(
      "edit",
      {
        path: "/tmp/b.ts",
        edits: [{ op: "update", diff: "@@ -1 +1 @@" }],
      },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: "/tmp/b.ts",
      after: "",
    });
  });

  it("maps edit patch create op to file-change with operation added", () => {
    const item = classifyToolExecution(
      "edit",
      {
        path: "/tmp/new.ts",
        edits: [{ op: "create", diff: "+new file" }],
      },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "added",
      filePath: "/tmp/new.ts",
      after: "",
    });
  });

  it("maps edit patch delete op to file-change with operation deleted", () => {
    const item = classifyToolExecution(
      "edit",
      {
        path: "/tmp/old.ts",
        edits: [{ op: "delete", diff: "-removed lines" }],
      },
      undefined,
    );
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "deleted",
      filePath: "/tmp/old.ts",
      after: "",
    });
  });

  it("maps edit patch with unknown or missing op to file-change with operation modified", () => {
    const unknownOp = classifyToolExecution(
      "edit",
      { path: "/tmp/a.ts", edits: [{ op: "bogus", diff: "@@ -1 +1 @@" }] },
      undefined,
    );
    expect(unknownOp).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: "/tmp/a.ts",
    });

    const missingOp = classifyToolExecution(
      "edit",
      { path: "/tmp/a.ts", edits: [{ diff: "@@ -1 +1 @@" }] },
      undefined,
    );
    expect(missingOp.kind).toBe("file-change");
    expect(missingOp).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: "/tmp/a.ts",
      after: "",
    });
  });

  it("maps edit with unrecognised args to file-change so it stays visible", () => {
    const item = classifyToolExecution("edit", { unexpected: true }, undefined);
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: "(edit)",
    });
  });

  it("maps write with unrecognised args to file-change so it stays visible", () => {
    const item = classifyToolExecution("write", { unexpected: true }, undefined);
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "write",
      operation: "added",
      filePath: "(write)",
    });
  });

  it("maps delete tool with path to file-change with operation deleted", () => {
    const item = classifyToolExecution("delete", { path: "/tmp/gone.ts" }, undefined);
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "delete",
      operation: "deleted",
      filePath: "/tmp/gone.ts",
      after: "",
      completed: false,
      restored: false,
    });
  });

  it("maps delete tool with filePath (legacy shape) to file-change with operation deleted", () => {
    const item = classifyToolExecution("delete", { filePath: "/tmp/gone.ts" }, undefined);
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "delete",
      operation: "deleted",
      filePath: "/tmp/gone.ts",
      after: "",
    });
  });

  it("maps delete tool without path to file-change with (delete) placeholder", () => {
    const item = classifyToolExecution("delete", { reason: "cleanup" }, undefined);
    expect(item).toMatchObject({
      kind: "file-change",
      toolName: "delete",
      operation: "deleted",
      filePath: "(delete)",
      after: "",
    });
  });

  it("maps bash to tool-call with truncated command summary", () => {
    const longCommand = "npm run ".repeat(30);
    const item = classifyToolExecution("bash", { command: longCommand }, undefined);
    expect(item.kind).toBe("tool-call");
    if (item.kind !== "tool-call") throw new Error("wrong kind");
    expect(item.toolName).toBe("bash");
    expect(item.summary.length).toBeLessThanOrEqual(80);
  });

  it("falls back to tool-call with toolName summary when args shape is unexpected", () => {
    const item = classifyToolExecution("read", "not-an-object", undefined);
    expect(item).toMatchObject({
      kind: "tool-call",
      toolName: "read",
      summary: "read",
    });
  });

  it("falls back to tool-call for unknown tool names", () => {
    const item = classifyToolExecution("notifications", { message: "hi" }, undefined);
    expect(item).toMatchObject({
      kind: "tool-call",
      toolName: "notifications",
    });
  });
});


describe("extractSubagentName", () => {
  it("returns subagent_type when present", () => {
    expect(extractSubagentName({ subagent_type: "explore" })).toBe("explore");
  });

  it("falls back to agent_type", () => {
    expect(extractSubagentName({ agent_type: "plan" })).toBe("plan");
  });

  it("falls back to agent", () => {
    expect(extractSubagentName({ agent: "oracle" })).toBe("oracle");
  });

  it("falls back to name", () => {
    expect(extractSubagentName({ name: "custom" })).toBe("custom");
  });

  it("returns 'subagent' when nothing matches", () => {
    expect(extractSubagentName({})).toBe("subagent");
  });

  it("returns 'subagent' when args are wrong types", () => {
    expect(extractSubagentName({ subagent_type: 123 })).toBe("subagent");
  });
});

describe("extractSubagentTaskName", () => {
  it("returns first 80 chars of assignment", () => {
    const assignment = "a".repeat(100);
    const result = extractSubagentTaskName({ assignment });
    expect(result).toBe("a".repeat(80) + "\u2026");
  });

  it("prefers assignment over description", () => {
    expect(extractSubagentTaskName({ assignment: "scan repo", description: "Scan" })).toBe("scan repo");
  });

  it("falls back to description", () => {
    expect(extractSubagentTaskName({ description: "Scan the repository" })).toBe("Scan the repository");
  });

  it("falls back to prompt", () => {
    expect(extractSubagentTaskName({ prompt: "scan the repo" })).toBe("scan the repo");
  });

  it("returns empty string when nothing matches", () => {
    expect(extractSubagentTaskName({})).toBe("");
  });

  it("returns empty string when fields are not strings", () => {
    expect(extractSubagentTaskName({ assignment: 123 })).toBe("");
  });
});

describe("summarizeToolCall", () => {
  it("returns notification prefix for notifications tool", () => {
    expect(summarizeToolCall("notifications", { message: "hello" })).toBe("通知：hello");
  });

  it("returns first 80 chars of bash command", () => {
    const cmd = "x".repeat(120);
    expect(summarizeToolCall("bash", { command: cmd })).toBe("x".repeat(80));
  });

  it("returns toolName when args missing", () => {
    expect(summarizeToolCall("unknown", null)).toBe("unknown");
  });

  it("uses path-like args for generic tool summaries", () => {
    expect(
      summarizeToolCall("skill", {
        path: "skill://superpowers:systematic-debugging/SKILL.md",
      }),
    ).toBe("skill: skill://superpowers:systematic-debugging/SKILL.md");
  });
});

describe("langFromPath", () => {
  it("detects typescript from .ts", () => {
    expect(langFromPath("src/foo.ts")).toBe("typescript");
  });

  it("detects tsx", () => {
    expect(langFromPath("src/Foo.tsx")).toBe("typescript");
  });

  it("detects javascript", () => {
    expect(langFromPath("foo.js")).toBe("javascript");
  });

  it("detects json", () => {
    expect(langFromPath("package.json")).toBe("json");
  });

  it("returns null for unknown extensions", () => {
    expect(langFromPath("README")).toBeNull();
  });
});
