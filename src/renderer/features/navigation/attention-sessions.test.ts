import { describe, expect, it } from "vitest";
import type { RuntimeStatusEntry } from "@shared/contracts/ipc";
import { diffAttentionSessions, type AttentionSession } from "./attention-sessions";

function entry(overrides: Partial<RuntimeStatusEntry> = {}): RuntimeStatusEntry {
  return {
    handle: "h1",
    runtimeState: "streaming",
    appPhase: "streaming",
    lifecycle: "streaming",
    projectId: "p1",
    sessionId: "s1",
    sessionFile: "/tmp/p1/s1.jsonl",
    sessionTitle: "Fix bug",
    workspaceMode: "shared-write",
    isolationMetadata: null,
    modelOverrides: { build: null, plan: null },
    ...overrides,
  };
}

function byHandle(entries: RuntimeStatusEntry[]): Record<string, RuntimeStatusEntry> {
  return Object.fromEntries(entries.map((e) => [e.handle, e]));
}

function attention(overrides: Partial<AttentionSession> = {}): AttentionSession {
  return {
    sessionId: "s1",
    handle: "h1",
    projectId: "p1",
    sessionFile: "/tmp/p1/s1.jsonl",
    title: "Fix bug",
    kind: "completed",
    stoppedAt: 1000,
    ...overrides,
  };
}

describe("diffAttentionSessions", () => {
  it("records a background session that finished streaming as completed", () => {
    const prev = byHandle([entry()]);
    const next = byHandle([entry({ runtimeState: "ready", appPhase: "ready", lifecycle: "ready" })]);
    const { upserts, removals } = diffAttentionSessions(prev, next, "active-h", {}, 5000);
    expect(removals).toEqual([]);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({ sessionId: "s1", kind: "completed", stoppedAt: 5000 });
  });

  it("records a background session that errored as failed", () => {
    const prev = byHandle([entry()]);
    const next = byHandle([
      entry({ runtimeState: "error", appPhase: "runtime-error", lifecycle: "error" }),
    ]);
    const { upserts } = diffAttentionSessions(prev, next, "active-h", {}, 5000);
    expect(upserts[0]).toMatchObject({ sessionId: "s1", kind: "failed" });
  });

  it("records a background session awaiting approval", () => {
    const prev = byHandle([entry()]);
    const next = byHandle([
      entry({ runtimeState: "awaiting-approval", appPhase: "awaiting-approval", lifecycle: "awaiting-approval" }),
    ]);
    const { upserts } = diffAttentionSessions(prev, next, "active-h", {}, 5000);
    expect(upserts[0]).toMatchObject({ sessionId: "s1", kind: "approval" });
  });

  it("never records the currently active session", () => {
    const prev = byHandle([entry()]);
    const next = byHandle([entry({ runtimeState: "ready", appPhase: "ready", lifecycle: "ready" })]);
    const { upserts, removals } = diffAttentionSessions(prev, next, "h1", {}, 5000);
    expect(upserts).toEqual([]);
    expect(removals).toEqual([]);
  });

  it("removes an existing entry when its session becomes active", () => {
    const existing = { s1: attention({ kind: "completed" }) };
    const prev = byHandle([entry({ runtimeState: "ready", appPhase: "ready", lifecycle: "ready" })]);
    const next = byHandle([entry({ runtimeState: "ready", appPhase: "ready", lifecycle: "ready" })]);
    const { removals } = diffAttentionSessions(prev, next, "h1", existing, 5000);
    expect(removals).toEqual(["s1"]);
  });

  it("records a session whose runtime disappeared while running as failed", () => {
    const prev = byHandle([entry()]);
    const { upserts } = diffAttentionSessions(prev, {}, "active-h", {}, 5000);
    expect(upserts[0]).toMatchObject({ sessionId: "s1", kind: "failed", sessionFile: "/tmp/p1/s1.jsonl" });
  });

  it("removes the entry when the session resumes streaming", () => {
    const existing = { s1: attention({ kind: "approval" }) };
    const prev = byHandle([
      entry({ runtimeState: "awaiting-approval", appPhase: "awaiting-approval", lifecycle: "awaiting-approval" }),
    ]);
    const next = byHandle([entry()]);
    const { upserts, removals } = diffAttentionSessions(prev, next, "active-h", existing, 5000);
    expect(upserts).toEqual([]);
    expect(removals).toEqual(["s1"]);
  });

  it("ignores runtimes that were never running", () => {
    const prev = byHandle([entry({ runtimeState: "ready", appPhase: "ready", lifecycle: "ready" })]);
    const next = byHandle([entry({ runtimeState: "ready", appPhase: "ready", lifecycle: "ready" })]);
    const { upserts, removals } = diffAttentionSessions(prev, next, "active-h", {}, 5000);
    expect(upserts).toEqual([]);
    expect(removals).toEqual([]);
  });

  it("ignores entries without a session id", () => {
    const prev = byHandle([entry({ sessionId: null })]);
    const next = byHandle([
      entry({ sessionId: null, runtimeState: "ready", appPhase: "ready", lifecycle: "ready" }),
    ]);
    const { upserts } = diffAttentionSessions(prev, next, "active-h", {}, 5000);
    expect(upserts).toEqual([]);
  });

  it("keeps the original stoppedAt when re-upserting", () => {
    const existing = { s1: attention({ kind: "approval", stoppedAt: 1000 }) };
    const prev = byHandle([
      entry({ runtimeState: "awaiting-approval", appPhase: "awaiting-approval", lifecycle: "awaiting-approval" }),
    ]);
    const next = byHandle([entry({ runtimeState: "ready", appPhase: "ready", lifecycle: "ready" })]);
    const { upserts } = diffAttentionSessions(prev, next, "active-h", existing, 9000);
    expect(upserts[0]).toMatchObject({ kind: "completed", stoppedAt: 1000 });
  });
});
