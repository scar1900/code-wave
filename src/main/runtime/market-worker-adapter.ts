import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { getMacOsPathWithLocalBin } from "@main/platform/path-env";
import type {
  AddMarketplaceInput,
  InstallMarketplacePluginInput,
  ListMarketplacesResult,
  ListMarketplacePluginsResult,
  RefreshMarketplacesResult,
  RemoveMarketplaceInput,
  SetMarketplacePluginEnabledInput,
  UninstallMarketplacePluginInput,
} from "@shared/contracts/ipc";

type MarketWorkerRequestMethod =
  | "listMarketplaces"
  | "listPlugins"
  | "installPlugin"
  | "uninstallPlugin"
  | "setPluginEnabled"
  | "addMarketplace"
  | "removeMarketplace"
  | "refreshMarketplaces"
  | "shutdown";

type MarketWorkerRequest = {
  id: string;
  method: MarketWorkerRequestMethod;
  params: Record<string, unknown>;
};

type MarketWorkerResponse =
  | { kind: "response"; id: string; ok: true; result: unknown }
  | { kind: "response"; id: string; ok: false; error: string };

type PendingRequest = {
  resolve: (value: MarketWorkerResponse) => void;
  reject: (error: Error) => void;
};

const DEFAULT_TIMEOUT_MS = 60_000;

function resolveBundledWorkerPath(candidate: string): string {
  if (!app.isPackaged) return candidate;
  const sep = "/";
  const marker = `${sep}app.asar${sep}`;
  const idx = candidate.indexOf(marker);
  if (idx === -1) return candidate;
  return `${candidate.slice(0, idx)}${sep}app.asar.unpacked${sep}${candidate.slice(idx + marker.length)}`;
}

function getBunExecutable(): string {
  if (app.isPackaged && process.resourcesPath) {
    const bundled = join(process.resourcesPath, "bin", "bun");
    if (existsSync(bundled)) {
      return bundled;
    }
  }
  return "bun";
}

export class MarketWorkerAdapter {
  constructor(
    private readonly options: {
      bunExecutable?: string;
      workerEntryPath?: string;
      requestTimeoutMs?: number;
    } = {},
  ) {}

  private child: ChildProcessWithoutNullStreams | null = null;
  private pendingRequests = new Map<string, PendingRequest>();
  private spawnPromise: Promise<void> | null = null;

  async listMarketplaces(): Promise<ListMarketplacesResult> {
    try {
      const result = await this.sendRequest("listMarketplaces", {});
      return {
        ok: true,
        marketplaces: (result as { marketplaces: ListMarketplacesResult extends { ok: true; marketplaces: infer T } ? T : never }).marketplaces,
      };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  async listMarketplacePlugins(
    projectPath: string,
  ): Promise<ListMarketplacePluginsResult> {
    try {
      const result = await this.sendRequest("listPlugins", { projectPath });
      return {
        ok: true,
        plugins: (result as { plugins: ListMarketplacePluginsResult extends { ok: true; plugins: infer T } ? T : never }).plugins,
      };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  async installMarketplacePlugin(
    input: InstallMarketplacePluginInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.sendSimpleRequest("installPlugin", input);
  }

  async uninstallMarketplacePlugin(
    input: UninstallMarketplacePluginInput,
  ): Promise<
    | { ok: true; mcpServerNames: string[]; removedMcpServers: string[] }
    | { ok: false; reason: string }
  > {
    try {
      const result = (await this.sendRequest("uninstallPlugin", input)) as {
        mcpServerNames?: string[];
        removedMcpServers?: string[];
      };
      return {
        ok: true,
        mcpServerNames: result?.mcpServerNames ?? [],
        removedMcpServers: result?.removedMcpServers ?? [],
      };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async setMarketplacePluginEnabled(
    input: SetMarketplacePluginEnabledInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.sendSimpleRequest("setPluginEnabled", input);
  }

  async addMarketplace(
    input: AddMarketplaceInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.sendSimpleRequest("addMarketplace", input);
  }

  async removeMarketplace(
    input: RemoveMarketplaceInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.sendSimpleRequest("removeMarketplace", input);
  }

  async refreshMarketplaces(): Promise<RefreshMarketplacesResult> {
    try {
      const result = await this.sendRequest("refreshMarketplaces", {});
      return {
        ok: true,
        updated: (result as { updated: RefreshMarketplacesResult extends { ok: true; updated: infer T } ? T : never }).updated,
      };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  async shutdown(): Promise<void> {
    if (!this.child) return;
    try {
      await this.sendRequest("shutdown", {});
    } catch {
      // ignore
    } finally {
      this.killChild();
    }
  }

  private async sendSimpleRequest(
    method: MarketWorkerRequestMethod,
    params: Record<string, unknown>,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      await this.sendRequest(method, params);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  private async sendRequest(
    method: MarketWorkerRequestMethod,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    await this.ensureSpawned();
    if (!this.child) {
      throw new Error("Market worker not available");
    }

    const id = randomUUID();
    const request: MarketWorkerRequest = { id, method, params };

    return new Promise((resolve, reject) => {
      const timeoutMs = this.options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
      const timer = setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`Market worker request timed out: ${method} (${id})`));
        }
      }, timeoutMs);

      this.pendingRequests.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve((value as Extract<MarketWorkerResponse, { ok: true }>).result);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.child?.stdin.write(`${JSON.stringify(request)}\n`);
    });
  }

  private async ensureSpawned(): Promise<void> {
    if (this.child) return;
    if (this.spawnPromise) {
      await this.spawnPromise;
      return;
    }

    this.spawnPromise = this.doSpawn();
    try {
      await this.spawnPromise;
    } finally {
      this.spawnPromise = null;
    }
  }

  private async doSpawn(): Promise<void> {
    const bunExecutable = this.options.bunExecutable ?? getBunExecutable();
    const workerEntryPath = this.options.workerEntryPath ?? this.getWorkerEntryPath();
    const child = spawn(bunExecutable, [workerEntryPath], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_TEMPLATE_DIR: "",
        PATH: getMacOsPathWithLocalBin(process.env.PATH),
      },
    });

    this.child = child;

    child.stderr.on("data", (chunk) => {
      const message = chunk.toString().trim();
      if (message) {
        console.warn(`[market-worker stderr] ${message}`);
      }
    });

    child.once("exit", (code, signal) => {
      if (this.child === child) {
        this.child = null;
        this.rejectAllPending(new Error(`Market worker exited (code=${code ?? "null"}, signal=${signal ?? "null"})`));
      }
    });

    const lineReader = createInterface({ input: child.stdout });
    lineReader.on("line", (line) => {
      this.handleWorkerLine(line);
    });

    // 等待 worker 初始化完成：发送一个 ping 风格的 listMarketplaces 请求。
    // 若 worker 在初始化默认源时失败，此请求会返回错误，便于上层捕获。
    const initResponse = await new Promise<MarketWorkerResponse>((resolve, reject) => {
      const id = randomUUID();
      const timeoutMs = this.options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error("Market worker startup timed out"));
      }, timeoutMs);

      this.pendingRequests.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      child.stdin.write(`${JSON.stringify({ id, method: "listMarketplaces", params: {} })}\n`);
    });

    if (!initResponse.ok) {
      this.killChild();
      throw new Error(typeof initResponse.error === "string" ? initResponse.error : "Market worker startup failed");
    }
  }

  private handleWorkerLine(line: string): void {
    if (!line.trim()) return;
    let message: MarketWorkerResponse;
    try {
      message = JSON.parse(line) as MarketWorkerResponse;
    } catch (err) {
      console.error("[market-worker adapter] failed to parse line:", err);
      return;
    }

    if (message.kind !== "response") return;

    const pending = this.pendingRequests.get(message.id);
    if (!pending) return;

    this.pendingRequests.delete(message.id);

    if (message.ok) {
      pending.resolve(message);
    } else {
      pending.reject(new Error(message.error));
    }
  }

  private rejectAllPending(reason: Error): void {
    for (const [, { reject }] of this.pendingRequests) {
      reject(reason);
    }
    this.pendingRequests.clear();
  }

  private killChild(): void {
    const child = this.child;
    this.child = null;
    if (child && !child.killed) {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
      // Escalate to SIGKILL to handle a worker stuck on an unresolved
      // promise. Without this, the child can survive app termination.
      const escalate = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* already exited */ }
      }, 1500);
      escalate.unref();
    }
    this.rejectAllPending(new Error("Market worker killed"));
  }

  private getWorkerEntryPath(): string {
    const candidates = [
      fileURLToPath(new URL("./market-worker/index.js", import.meta.url)),
      fileURLToPath(new URL("../market-worker/index.js", import.meta.url)),
      fileURLToPath(new URL("../../market-worker/index.js", import.meta.url)),
    ];

    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return resolveBundledWorkerPath(candidate);
      }
    }

    return resolveBundledWorkerPath(candidates[0]);
  }
}
