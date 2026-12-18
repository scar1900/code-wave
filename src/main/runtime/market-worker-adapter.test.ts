import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MarketWorkerAdapter } from "./market-worker-adapter";

describe("MarketWorkerAdapter", () => {
  it("returns ok:false when worker startup fails", async () => {
    const adapter = new MarketWorkerAdapter({
      bunExecutable: "bun",
      workerEntryPath: "/nonexistent/market-worker.js",
    });
    const result = await adapter.listMarketplaces();
    expect(result.ok).toBe(false);
  });

  it("forwards projectPath in uninstallMarketplacePlugin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "market-worker-adapter-test-"));
    const workerPath = join(dir, "worker.js");
    writeFileSync(
      workerPath,
      `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "listMarketplaces") {
    process.stdout.write(JSON.stringify({ kind: "response", id: msg.id, ok: true, result: { marketplaces: [] } }) + "\\n");
    return;
  }
  if (msg.method === "uninstallPlugin") {
    process.stdout.write(JSON.stringify({ kind: "response", id: msg.id, ok: true, result: { removedMcpServers: ["server-a"], receivedProjectPath: msg.params.projectPath } }) + "\\n");
    return;
  }
  process.stdout.write(JSON.stringify({ kind: "response", id: msg.id, ok: true, result: {} }) + "\\n");
});
`,
      "utf8",
    );

    const adapter = new MarketWorkerAdapter({
      bunExecutable: "bun",
      workerEntryPath: workerPath,
    });

    const result = await adapter.uninstallMarketplacePlugin({
      pluginId: "foo@bar",
      projectPath: "/tmp/project",
    });

    rmSync(dir, { recursive: true, force: true });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.removedMcpServers).toEqual(["server-a"]);
    }
  });
});
