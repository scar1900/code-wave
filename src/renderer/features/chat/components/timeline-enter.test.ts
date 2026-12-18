import { describe, expect, it } from "vitest";
import type { TimelineItem } from "../conversation-timeline";
import { isLiveTimeline, nextEnterSnapshot } from "./timeline-enter";

function message(
  id: string,
  role: "user" | "assistant",
  isStreaming = false,
): TimelineItem {
  return { kind: "message", id, role, text: id, isStreaming };
}

describe("nextEnterSnapshot", () => {
  it("skips a settled first snapshot", () => {
    const timeline = [message("u1", "user"), message("a1", "assistant")];
    const snap = nextEnterSnapshot(null, timeline, "ready");
    expect(isLiveTimeline(timeline, "ready")).toBe(false);
    expect([...snap.entering]).toEqual([]);
  });

  it("stamps only the current turn of a live first snapshot", () => {
    const timeline = [
      message("u1", "user"),
      message("a1", "assistant"),
      message("u2", "user"),
      message("a2", "assistant", true),
    ];
    const snap = nextEnterSnapshot(null, timeline, "streaming");
    expect([...snap.entering]).toEqual(["u2", "a2"]);
  });

  it("stamps ids that appear after the snapshot", () => {
    const first = nextEnterSnapshot(null, [message("u1", "user"), message("a1", "assistant")], "ready");
    const next = nextEnterSnapshot(
      first,
      [message("u1", "user"), message("a1", "assistant"), message("u2", "user")],
      "streaming",
    );
    expect([...next.entering]).toEqual(["u2"]);
  });

  it("treats a fully replaced timeline as a new snapshot", () => {
    const first = nextEnterSnapshot(null, [message("u1", "user")], "streaming");
    expect([...first.entering]).toEqual(["u1"]);
    const replaced = nextEnterSnapshot(
      first,
      [message("other-u", "user"), message("other-a", "assistant")],
      "ready",
    );
    expect([...replaced.entering]).toEqual([]);
  });
});
