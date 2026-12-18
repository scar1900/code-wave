import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MarketWorkerAdapter } from "./market-worker-adapter";

/**
 * Create a temporary mock worker script that responds to specific methods.
 * The mock worker reads JSON-newline requests from stdin and writes responses to stdout.
 *
 * @param responses - Map of method name → full response object (including kind, ok, result)
 * @param dirs     - Array to track temp directories for cleanup
 * @returns Absolute path to the mock worker script
 */
function createMockWorkerScript(
  responses: Record<string, unknown>,
  dirs: string[],
): string {
  const dir = mkdtempSync(join(tmpdir(), "market-worker-test-"));
  dirs.push(dir);
  const scriptPath = join(dir, "mock-worker.js");
  const script = [
    `const responses = ${JSON.stringify(responses)};`,
    `const readline = require("node:readline");`,
    `const rl = readline.createInterface({ input: process.stdin });`,
    `rl.on("line", (line) => {`,
    `  const msg = JSON.parse(line);`,
    `  const response = responses[msg.method] ?? { kind: "response", id: msg.id, ok: true, result: {} };`,
    `  response.id = msg.id;`,
    `  process.stdout.write(JSON.stringify(response) + "\\n");`,
    `  if (msg.method === "shutdown") process.exit(0);`,
    `});`,
  ].join("\n");
  writeFileSync(scriptPath, script, "utf8");
  return scriptPath;
}

describe("MarketWorkerAdapter integration", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    tempDirs.length = 0;
  });

  it("lists marketplaces through mock worker", async () => {
    const script = createMockWorkerScript(
      {
        listMarketplaces: {
          kind: "response",
          ok: true,
          result: {
            ok: true,
            marketplaces: [
              {
                name: "alpha",
                sourceType: "github",
                sourceUri: "owner/alpha",
              },
            ],
          },
        },
      },
      tempDirs,
    );
    const adapter = new MarketWorkerAdapter({
      bunExecutable: process.execPath,
      workerEntryPath: script,
    });

    const result = await adapter.listMarketplaces();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.marketplaces).toHaveLength(1);
      expect(result.marketplaces[0].name).toBe("alpha");
    }

    await adapter.shutdown();
  });

  it("wraps successful worker marketplace payloads in the IPC ok shape", async () => {
    const script = createMockWorkerScript(
      {
        listMarketplaces: {
          kind: "response",
          ok: true,
          result: {
            marketplaces: [
              {
                name: "alpha",
                sourceType: "github",
                sourceUri: "owner/alpha",
              },
            ],
          },
        },
      },
      tempDirs,
    );
    const adapter = new MarketWorkerAdapter({
      bunExecutable: process.execPath,
      workerEntryPath: script,
    });

    const result = await adapter.listMarketplaces();
    expect(result).toEqual({
      ok: true,
      marketplaces: [
        {
          name: "alpha",
          sourceType: "github",
          sourceUri: "owner/alpha",
        },
      ],
    });

    await adapter.shutdown();
  });

  it("returns error on worker timeout", async () => {
    const dir = mkdtempSync(join(tmpdir(), "market-worker-test-"));
    tempDirs.push(dir);
    const slowScript = join(dir, "slow.js");
    writeFileSync(slowScript, "", "utf8");
    const adapter = new MarketWorkerAdapter({
      bunExecutable: process.execPath,
      workerEntryPath: slowScript,
      requestTimeoutMs: 500,
    });

    const result = await adapter.listMarketplaces();
    expect(result.ok).toBe(false);
  });
});
