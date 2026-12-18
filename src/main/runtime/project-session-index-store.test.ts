import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ProjectSessionIndexStore } from "./project-session-index-store";

describe("ProjectSessionIndexStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("round-trips the last session pointer for a project", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-session-index-"));
    dirs.push(dir);
    const store = new ProjectSessionIndexStore(join(dir, "project-session-index.json"));

    await store.setPointer({
      projectId: "project-a",
      agentId: "default",
      lastSessionId: "session-1",
      lastSessionFile: "/tmp/project-a/.sessions/session-1.jsonl",
      updatedAt: "2026-07-01T12:00:00.000Z",
    });

    await expect(store.getPointer("project-a")).resolves.toEqual({
      projectId: "project-a",
      agentId: "default",
      lastSessionId: "session-1",
      lastSessionFile: "/tmp/project-a/.sessions/session-1.jsonl",
      updatedAt: "2026-07-01T12:00:00.000Z",
    });
  });
});
