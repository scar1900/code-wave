import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PermissionRulesFileStore } from "./permission-rules-file-store";

describe("PermissionRulesFileStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("stores and retrieves a project-scoped rule by command rule key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-permission-rules-"));
    dirs.push(dir);
    const store = new PermissionRulesFileStore(join(dir, "permission-rules.json"));

    await store.setRule({
      projectId: "project-a",
      commandClass: "patch-apply",
      ruleKey: "tool:edit",
      decision: "deny",
      updatedAt: "2026-07-01T12:00:00.000Z",
    });

    await expect(
      store.getDecision("project-a", "tool:edit"),
    ).resolves.toBe("deny");
  });

  it("does not apply a denied ls rule to other read-only commands", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-permission-rules-"));
    dirs.push(dir);
    const store = new PermissionRulesFileStore(join(dir, "permission-rules.json"));

    await store.setRule({
      projectId: "project-a",
      commandClass: "read-shell",
      ruleKey: "bash:ls",
      decision: "deny",
      updatedAt: "2026-07-01T12:00:00.000Z",
    });

    await expect(store.getDecision("project-a", "bash:ls")).resolves.toBe("deny");
    await expect(store.getDecision("project-a", "bash:rg")).resolves.toBeNull();
  });
});
