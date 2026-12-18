import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { ProjectSessionCatalog } from "@main/runtime/project-session-catalog";
import { reduceTimeline, createInitialTimeline } from "@renderer/features/chat/runtime-event-reducer";
import type { TimelineItem } from "@renderer/features/chat/conversation-timeline";
import { groupTimelineForRender } from "./components/timeline-grouping";

/**
 * End-to-end restore replay: a transcript written in the shapes the SDK
 * actually persists today (`toolCall` content blocks + top-level `toolResult`
 * messages) must survive parse + reduce and still show the file modification,
 * the user message and the final assistant reply.
 */

const SESSION_TIMESTAMP = "2026-11-26T08:00:00.000Z";

/** Same transcript the SDK writes, with a swappable tool result `details`. */
function transcriptLines(details: Record<string, unknown>): unknown[] {
  return [
    {
      type: "session",
      version: 3,
      id: "sess-e2e",
      timestamp: SESSION_TIMESTAMP,
      cwd: "/tmp/proj",
    },
    {
      type: "message",
      id: "m-user",
      parentId: null,
      timestamp: SESSION_TIMESTAMP,
      message: {
        role: "user",
        content: [{ type: "text", text: "改一下文件" }],
      },
    },
    {
      type: "message",
      id: "m-assistant-1",
      parentId: "m-user",
      timestamp: SESSION_TIMESTAMP,
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "好的" },
          {
            type: "toolCall",
            id: "call_e2e",
            name: "edit",
            arguments: {
              path: "/tmp/proj/a.ts",
              edits: [{ old_text: "old line", new_text: "new line" }],
            },
            intent: "修改 a.ts",
            partialArgs: "",
            streamIndex: 0,
          },
        ],
      },
    },
    {
      type: "message",
      id: "m-tool-result",
      parentId: "m-assistant-1",
      timestamp: SESSION_TIMESTAMP,
      message: {
        role: "toolResult",
        toolCallId: "call_e2e",
        toolName: "edit",
        content: [{ type: "text", text: "Edited" }],
        details,
      },
    },
    {
      type: "message",
      id: "m-assistant-2",
      parentId: "m-tool-result",
      timestamp: SESSION_TIMESTAMP,
      message: {
        role: "assistant",
        content: [{ type: "text", text: "完成" }],
      },
    },
  ];
}

function messageTexts(items: TimelineItem[], role: "user" | "assistant"): string[] {
  return items.flatMap((item) =>
    item.kind === "message" && item.role === role ? [item.text] : [],
  );
}

describe("session restore replay", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
    dirs.length = 0;
  });

  async function replay(details: Record<string, unknown>) {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-session-restore-"));
    dirs.push(dir);
    const file = join(dir, "session.jsonl");
    await writeFile(
      file,
      transcriptLines(details).map((line) => JSON.stringify(line)).join("\n") + "\n",
      "utf8",
    );

    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });
    const envelopes = await catalog.readTranscriptEvents(file);
    let timeline = createInitialTimeline();
    for (const envelope of envelopes) {
      timeline = reduceTimeline(timeline, envelope.event, {
        isRestoring: true,
        now: envelope.at,
      });
    }
    return { envelopes, timeline };
  }

  it("replays a successful edit into a file-change timeline item", async () => {
    const { envelopes, timeline } = await replay({
      oldText: "old line",
      newText: "new line",
      diff: "-old line\n+new line",
      path: "/tmp/proj/a.ts",
    });

    const eventTypes = envelopes.map((envelope) => envelope.event.type);
    expect(eventTypes).toContain("tool-start");
    expect(eventTypes).toContain("tool-end");

    const firstTextIndex = eventTypes.indexOf("text-delta");
    const startIndex = eventTypes.indexOf("tool-start");
    const endIndex = eventTypes.indexOf("tool-end");
    expect(firstTextIndex).toBeGreaterThanOrEqual(0);
    expect(startIndex).toBeGreaterThan(firstTextIndex);
    expect(endIndex).toBeGreaterThan(startIndex);

    const start = envelopes[startIndex].event;
    if (start.type !== "tool-start") throw new Error("expected tool-start");
    expect(start.toolName).toBe("edit");
    expect(start.toolCallId).toBe("call_e2e");
    expect(start.intent).toBe("修改 a.ts");
    expect(start.args).toMatchObject({ path: "/tmp/proj/a.ts" });

    const end = envelopes[endIndex].event;
    if (end.type !== "tool-end") throw new Error("expected tool-end");
    expect(end.isError).toBe(false);
    expect(end.result).toMatchObject({
      details: {
        path: "/tmp/proj/a.ts",
        oldText: "old line",
        newText: "new line",
      },
    });

    const fileChange = timeline.find((item) => item.kind === "file-change");
    if (!fileChange || fileChange.kind !== "file-change") {
      throw new Error("expected a file-change timeline item");
    }
    expect(fileChange).toMatchObject({
      toolName: "edit",
      toolCallId: "call_e2e",
      filePath: "/tmp/proj/a.ts",
      operation: "modified",
      before: "old line",
      after: "new line",
      isError: false,
      completed: true,
      restored: true,
    });
    expect(fileChange.diff).toBe("-old line\n+new line");

    expect(messageTexts(timeline, "user")).toEqual(["改一下文件"]);
    expect(messageTexts(timeline, "assistant")).toContain("好的");
    expect(messageTexts(timeline, "assistant")).toContain("完成");

    const fileChangeIndex = timeline.indexOf(fileChange);
    const finishedIndex = timeline.findIndex(
      (item) => item.kind === "message" && item.role === "assistant" && item.text === "完成",
    );
    expect(finishedIndex).toBeGreaterThan(fileChangeIndex);
  });

  it("marks a failed edit as an error while still completing the file-change item", async () => {
    const { timeline } = await replay({
      isError: true,
      error: "failed",
      path: "/tmp/proj/a.ts",
    });

    const fileChange = timeline.find((item) => item.kind === "file-change");
    if (!fileChange || fileChange.kind !== "file-change") {
      throw new Error("expected a file-change timeline item");
    }
    expect(fileChange.isError).toBe(true);
    expect(fileChange.completed).toBe(true);
    expect(fileChange.filePath).toBe("/tmp/proj/a.ts");
    expect(fileChange.before).toBe("old line");
    expect(fileChange.after).toBe("new line");
    expect(fileChange.errorDetail).toContain("failed");

    expect(messageTexts(timeline, "user")).toEqual(["改一下文件"]);
    expect(messageTexts(timeline, "assistant")).toContain("完成");
  });

  it("reconstructs a turn-work item for a restored turn", async () => {
    const { timeline } = await replay({
      oldText: "old line",
      newText: "new line",
      diff: "-old line\n+new line",
      path: "/tmp/proj/a.ts",
    });

    const turnEnd = timeline.find((item) => item.kind === "turn-end");
    if (!turnEnd || turnEnd.kind !== "turn-end") {
      throw new Error("expected a turn-end timeline item");
    }
    expect(turnEnd.endReason).toBe("completed");
    expect(turnEnd.startedAt).toBeLessThanOrEqual(turnEnd.endedAt);

    const rendered = groupTimelineForRender(timeline);
    const turnWork = rendered.find((r) => r.kind === "turn-work");
    if (!turnWork || turnWork.kind !== "turn-work") {
      throw new Error("expected a turn-work render item");
    }
    expect(turnWork.items.some((r) => r.kind === "file-change-group")).toBe(true);

    const last = rendered[rendered.length - 1];
    if (last.kind !== "message") throw new Error("expected the summary message last");
    expect(last.item.role).toBe("assistant");
    expect(last.item.text).toBe("完成");
  });
});
