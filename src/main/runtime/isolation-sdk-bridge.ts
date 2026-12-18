// Node 24 refuses to type-strip TypeScript under node_modules, so the SDK's
// worktree module must execute in Bun. This bridge runs the Bun-side SDK shim
// over JSON-lines stdio; its protocol matches src/sidecar/isolation-shim.js.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import type { SdkDeps } from "./session-isolation-manager";

const pending = new Map<
  number,
  {
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
  }
>();

let shimProcess: ChildProcessWithoutNullStreams | null = null;
let nextRequestId = 1;

function getBunExecutable(): string {
  if (app.isPackaged && process.resourcesPath) {
    const bundled = join(process.resourcesPath, "bin", "bun");
    if (existsSync(bundled)) {
      return bundled;
    }
  }
  return "bun";
}

function resolveShimEntryPath(): string {
  const candidates = [
    fileURLToPath(new URL("./sidecar/isolation-shim.js", import.meta.url)),
    fileURLToPath(new URL("../sidecar/isolation-shim.js", import.meta.url)),
    fileURLToPath(new URL("../../sidecar/isolation-shim.js", import.meta.url)),
  ];
  const candidate = candidates.find(existsSync) ?? candidates[0];

  if (!app.isPackaged) return candidate;
  return candidate.replace("/app.asar/", "/app.asar.unpacked/");
}

function rejectPending(error: Error): void {
  for (const { reject } of pending.values()) {
    reject(error);
  }
  pending.clear();
}

function ensureShimProcess(): ChildProcessWithoutNullStreams {
  if (shimProcess && !shimProcess.killed && shimProcess.exitCode === null) {
    return shimProcess;
  }

  const child = spawn(getBunExecutable(), [resolveShimEntryPath()], {
    stdio: "pipe",
  });
  shimProcess = child;

  const stdout = createInterface({ input: child.stdout });
  stdout.on("line", (line) => {
    if (!line.trim()) return;

    let response: {
      id: number;
      ok: boolean;
      value?: unknown;
      error?: { message: string; name: string; stack?: string };
    };
    try {
      response = JSON.parse(line);
    } catch {
      return;
    }

    const request = pending.get(response.id);
    if (!request) return;
    pending.delete(response.id);

    if (response.ok) {
      request.resolve(response.value);
      return;
    }

    const error = new Error(response.error?.message ?? "isolation shim request failed");
    error.name = response.error?.name ?? "Error";
    if (response.error?.stack) error.stack = response.error.stack;
    request.reject(error);
  });

  child.on("error", (error) => {
    if (shimProcess === child) shimProcess = null;
    rejectPending(error);
  });
  child.on("exit", (code, signal) => {
    if (shimProcess === child) shimProcess = null;
    rejectPending(new Error(`isolation shim exited (code=${code}, signal=${signal})`));
  });

  return child;
}

function call<T>(method: string, args: unknown[]): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const id = nextRequestId++;
  pending.set(id, { resolve: (value) => resolve(value as T), reject });

  try {
    ensureShimProcess().stdin.write(`${JSON.stringify({ id, method, args })}\n`);
  } catch (error) {
    pending.delete(id);
    reject(error);
  }

  return promise;
}

export async function buildBridgedSdkDeps(overrides?: Partial<SdkDeps>): Promise<SdkDeps> {
  return {
    getRepoRoot: overrides?.getRepoRoot ?? ((cwd) => call("getRepoRoot", [cwd])),
    captureBaseline:
      overrides?.captureBaseline ?? ((repoRoot) => call("captureBaseline", [repoRoot])),
    parseIsolationMode:
      overrides?.parseIsolationMode ??
      (async (mode) => {
        const result = await call<number | null>("parseIsolationMode", [mode]);
        return result ?? undefined;
      }),
    ensureIsolation:
      overrides?.ensureIsolation ??
      ((baseCwd, id, preferred) => call("ensureIsolation", [baseCwd, id, preferred])),
    captureDeltaPatch:
      overrides?.captureDeltaPatch ??
      ((isolationDir, baseline) => call("captureDeltaPatch", [isolationDir, baseline])),
    commitToBranch:
      overrides?.commitToBranch ??
      ((isolationDir, baseline, taskId, description) =>
        call("commitToBranch", [isolationDir, baseline, taskId, description])),
    mergeTaskBranches:
      overrides?.mergeTaskBranches ??
      ((repoRoot, branches) => call("mergeTaskBranches", [repoRoot, branches])),
    branchExists:
      overrides?.branchExists ?? ((repoRoot, branchName) => call("branchExists", [repoRoot, branchName])),
    applyNestedPatches:
      overrides?.applyNestedPatches ??
      ((repoRoot, patches) => call("applyNestedPatches", [repoRoot, patches])),
    cleanupTaskBranches:
      overrides?.cleanupTaskBranches ??
      ((repoRoot, branches) => call("cleanupTaskBranches", [repoRoot, branches])),
    cleanupIsolation:
      overrides?.cleanupIsolation ?? ((handle) => call("cleanupIsolation", [handle])),
  };
}
