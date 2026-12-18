import { describe, expect, it } from "vitest";
import type {
  FileChangeTimelineItem,
  MessageTimelineItem,
  SubagentTimelineItem,
  TimelineItem,
} from "./conversation-timeline";
import {
  extractSubagentReportedFileChanges,
  summarizeFileChanges,
  type FileChangeSummaryGroup,
} from "./file-change-summary";

function makeFileChange(
  overrides: Partial<FileChangeTimelineItem> = {},
): FileChangeTimelineItem {
  return {
    kind: "file-change",
    id: "fc1",
    toolCallId: "call_1",
    toolName: "edit",
    filePath: "src/a.ts",
    operation: "added",
    before: "old",
    after: "new",
    isError: false,
    completed: true,
    restored: false,
    ...overrides,
  };
}

function userMessage(id: string): MessageTimelineItem {
  return { kind: "message", id, role: "user", text: "go", isStreaming: false };
}

function flattenedItems(groups: FileChangeSummaryGroup[]): FileChangeTimelineItem[] {
  const items: FileChangeTimelineItem[] = [];
  for (const group of groups) {
    items.push(...group.added, ...group.modified, ...group.deleted);
  }
  return items;
}

describe("summarizeFileChanges", () => {
  it("returns [] when the timeline has no user message", () => {
    expect(summarizeFileChanges([])).toEqual([]);
    expect(summarizeFileChanges([makeFileChange()])).toEqual([]);
  });

  it("only summarizes file changes after the last user message", () => {
    const before = makeFileChange({ id: "before", filePath: "a.md" });
    const between = makeFileChange({ id: "between", filePath: "b.md" });
    const after = makeFileChange({ id: "after", filePath: "c.md" });
    const timeline: TimelineItem[] = [
      before,
      userMessage("u1"),
      between,
      userMessage("u2"),
      after,
    ];

    const kept = flattenedItems(summarizeFileChanges(timeline));

    expect(kept.map((item) => item.id)).toEqual(["after"]);
  });

  it("excludes running, errored, and restored file changes", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      makeFileChange({ id: "running", completed: false }),
      makeFileChange({ id: "errored", isError: true }),
      makeFileChange({ id: "restored", restored: true }),
      makeFileChange({ id: "kept" }),
    ];

    const kept = flattenedItems(summarizeFileChanges(timeline));

    expect(kept.map((item) => item.id)).toEqual(["kept"]);
  });

  it("excludes placeholder and empty file paths", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      makeFileChange({ id: "edit-ph", filePath: "(edit)" }),
      makeFileChange({ id: "write-ph", filePath: "(write)" }),
      makeFileChange({ id: "delete-ph", filePath: "(delete)" }),
      makeFileChange({ id: "empty", filePath: "" }),
      makeFileChange({ id: "blank", filePath: "   " }),
      makeFileChange({ id: "kept", filePath: "notes.md" }),
    ];

    const kept = flattenedItems(summarizeFileChanges(timeline));

    expect(kept.map((item) => item.id)).toEqual(["kept"]);
  });

  it("classifies paths into document, code, and other (case-insensitive)", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      makeFileChange({ id: "md", filePath: "readme.md" }),
      makeFileChange({ id: "mdx", filePath: "guide.mdx" }),
      makeFileChange({ id: "md-upper", filePath: "README.MD" }),
      makeFileChange({ id: "ts", filePath: "src/a.ts" }),
      makeFileChange({ id: "make", filePath: "Makefile" }),
      makeFileChange({ id: "docker", filePath: "docker/Dockerfile" }),
      makeFileChange({ id: "unknown", filePath: "notes.unknown" }),
      makeFileChange({ id: "png", filePath: "img.png" }),
    ];

    const groups = summarizeFileChanges(timeline);
    const byCategory = (category: FileChangeSummaryGroup["category"]) =>
      groups.find((group) => group.category === category)!;

    expect(groups.map((group) => group.category)).toEqual(["document", "code", "other"]);
    expect(byCategory("document").added.map((item) => item.filePath)).toEqual([
      "readme.md",
      "guide.mdx",
      "README.MD",
    ]);
    expect(byCategory("code").added.map((item) => item.filePath)).toEqual([
      "src/a.ts",
      "Makefile",
      "docker/Dockerfile",
    ]);
    expect(byCategory("other").added.map((item) => item.filePath)).toEqual([
      "notes.unknown",
      "img.png",
    ]);
  });

  it("orders operations added → modified → deleted per category and categories document → code → other, skipping empty ones", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      makeFileChange({ id: "o-del", filePath: "logo.png", operation: "deleted" }),
      makeFileChange({ id: "o-mod", filePath: "logo.png", operation: "modified" }),
      makeFileChange({ id: "o-add", filePath: "logo.png", operation: "added" }),
      makeFileChange({ id: "c-del", filePath: "src/b.ts", operation: "deleted" }),
      makeFileChange({ id: "c-mod", filePath: "src/b.ts", operation: "modified" }),
      makeFileChange({ id: "d-mod", filePath: "readme.md", operation: "modified" }),
      makeFileChange({ id: "d-add", filePath: "readme.md", operation: "added" }),
    ];

    const groups = summarizeFileChanges(timeline);
    const [docGroup, codeGroup, otherGroup] = groups;

    expect(groups.map((group) => group.category)).toEqual(["document", "code", "other"]);
    expect(docGroup.added.map((item) => item.id)).toEqual(["d-add"]);
    expect(docGroup.modified.map((item) => item.id)).toEqual(["d-mod"]);
    expect(docGroup.deleted).toEqual([]);
    expect(codeGroup.modified.map((item) => item.id)).toEqual(["c-mod"]);
    expect(codeGroup.deleted.map((item) => item.id)).toEqual(["c-del"]);
    expect(otherGroup.added.map((item) => item.id)).toEqual(["o-add"]);
    expect(otherGroup.modified.map((item) => item.id)).toEqual(["o-mod"]);
    expect(otherGroup.deleted.map((item) => item.id)).toEqual(["o-del"]);
  });

  it("skips categories with no eligible file changes", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      makeFileChange({ id: "doc", filePath: "readme.md" }),
      makeFileChange({ id: "code", filePath: "src/a.ts" }),
    ];

    expect(summarizeFileChanges(timeline).map((group) => group.category)).toEqual([
      "document",
      "code",
    ]);
  });

  it("dedupes by file path within one operation keeping the last occurrence, while different operations on the same path both survive", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      makeFileChange({
        id: "add-1",
        filePath: "src/new.ts",
        operation: "added",
        before: undefined,
        after: "v1",
      }),
      makeFileChange({
        id: "add-2",
        filePath: "src/new.ts",
        operation: "added",
        before: undefined,
        after: "v2",
        diff: "--- a/src/new.ts\n+++ b/src/new.ts",
      }),
      makeFileChange({
        id: "mod-1",
        filePath: "src/new.ts",
        operation: "modified",
        before: "v2",
        after: "v3",
      }),
      makeFileChange({ id: "del-1", filePath: "src/old.ts", operation: "deleted", after: "old" }),
      makeFileChange({ id: "del-2", filePath: "src/old.ts", operation: "deleted", after: "" }),
    ];

    const groups = summarizeFileChanges(timeline);
    const code = groups.find((group) => group.category === "code")!;

    expect(code.added).toHaveLength(1);
    expect(code.added[0].id).toBe("add-2");
    expect(code.modified).toHaveLength(1);
    expect(code.modified[0].id).toBe("mod-1");
    expect(code.deleted).toHaveLength(1);
    expect(code.deleted[0].id).toBe("del-2");
  });

  it("preserves filePath, before, after, diff, and toolCallId on kept records", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      makeFileChange({
        id: "keep",
        toolCallId: "call_x",
        filePath: "docs/api.md",
        operation: "modified",
        before: "old text",
        after: "new text",
        diff: "custom diff",
      }),
    ];

    const groups = summarizeFileChanges(timeline);
    const docGroup = groups.find((group) => group.category === "document")!;

    expect(docGroup.modified).toEqual([
      expect.objectContaining({
        id: "keep",
        toolCallId: "call_x",
        filePath: "docs/api.md",
        operation: "modified",
        before: "old text",
        after: "new text",
        diff: "custom diff",
      }),
    ]);
  });
});

describe("extractSubagentReportedFileChanges", () => {
  const block = (content: string) =>
    `<code-wave-changed-files>${content}</code-wave-changed-files>`;

  function makeSubagent(
    overrides: Partial<SubagentTimelineItem> = {},
  ): SubagentTimelineItem {
    return {
      kind: "subagent",
      id: "sa1",
      toolCallId: "call_sa1",
      subagentName: "task",
      taskName: "DoWork",
      description: "work",
      status: "completed",
      preview: "",
      previewKind: "description",
      lastUpdatedAt: 0,
      result: block("src/a.ts"),
      timeline: [],
      ...overrides,
    };
  }

  it("extracts valid relative paths from a completed subagent result", () => {
    const items = extractSubagentReportedFileChanges(
      makeSubagent({
        result: `Started...\n${block("src/a.ts\nsrc/b.tsx")}\nFinished.`,
      }),
    );
    expect(items).toHaveLength(2);
    expect(items.map((fc) => fc.filePath)).toEqual(["src/a.ts", "src/b.tsx"]);
    items.forEach((fc, index) => {
      expect(fc).toEqual(
        expect.objectContaining({
          kind: "file-change",
          id: `subagent-report:sa1:${index}`,
          toolCallId: "call_sa1",
          toolName: "edit",
          operation: "modified",
          after: "",
          isError: false,
          completed: true,
          restored: false,
        }),
      );
    });
  });

  it("returns [] for an empty block", () => {
    expect(extractSubagentReportedFileChanges(makeSubagent({ result: block("") }))).toEqual([]);
  });

  it("returns [] while the subagent is still running", () => {
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ status: "running", result: block("src/a.ts") }),
      ),
    ).toEqual([]);
  });

  it("returns [] when the subagent errored", () => {
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ status: "error", result: block("src/a.ts") }),
      ),
    ).toEqual([]);
  });

  it("returns [] when the result is missing or not a string", () => {
    expect(extractSubagentReportedFileChanges(makeSubagent({ result: undefined }))).toEqual([]);
    // The type only allows strings; force a non-string to exercise the
    // defensive `typeof` gate against a malformed reducer payload.
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: 42 as unknown as string }),
      ),
    ).toEqual([]);
  });

  it("returns [] when the block tags are missing", () => {
    expect(extractSubagentReportedFileChanges(makeSubagent({ result: "no block here" }))).toEqual([]);
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: "<code-wave-changed-files>src/a.ts" }),
      ),
    ).toEqual([]);
  });

  it("returns [] for a nested or duplicated block", () => {
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: block(block("src/a.ts")) }),
      ),
    ).toEqual([]);
  });

  it("returns [] when more than one block is present", () => {
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: `${block("src/a.ts")}\n${block("src/b.ts")}` }),
      ),
    ).toEqual([]);
  });

  it("rejects the whole block when a line is an absolute path", () => {
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: block("/etc/hosts\nsrc/a.ts") }),
      ),
    ).toEqual([]);
  });

  it("rejects the whole block when a line escapes the workspace", () => {
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: block("src/a.ts\n../secret.ts") }),
      ),
    ).toEqual([]);
  });

  it("rejects the whole block for bullet or prose lines", () => {
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: block("- x.md\nsrc/a.ts") }),
      ),
    ).toEqual([]);
    expect(
      extractSubagentReportedFileChanges(
        makeSubagent({ result: block("Updated two files\nsrc/a.ts") }),
      ),
    ).toEqual([]);
  });

  it("parses a JSON-stringified result and still yields the paths", () => {
    const items = extractSubagentReportedFileChanges(
      makeSubagent({
        result: JSON.stringify({
          output: `Done.\n${block("src/a.ts\nsrc/b.ts")}\nMore.`,
        }),
      }),
    );
    expect(items.map((fc) => fc.filePath)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("normalizes backslash separators", () => {
    const items = extractSubagentReportedFileChanges(
      makeSubagent({ result: block("src\\a.ts\nsrc\\b\\c.ts") }),
    );
    expect(items.map((fc) => fc.filePath)).toEqual(["src/a.ts", "src/b/c.ts"]);
  });

  it("dedupes duplicate paths within one block keeping the first", () => {
    const items = extractSubagentReportedFileChanges(
      makeSubagent({ result: block("src/a.ts\nsrc/a.ts") }),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual(
      expect.objectContaining({ filePath: "src/a.ts", id: "subagent-report:sa1:0" }),
    );
  });
});
