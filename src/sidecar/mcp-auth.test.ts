import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";

// mcp-auth.js 只从 pi-utils 导入 getMCPConfigPath；config-writer 的 readMCPConfigFile
// 在运行时还需要 isEnoent 判定文件缺失。pi-utils 本体不依赖 bun 内建，可部分 mock：
// 保留真实实现（pi-ai 等内部还用到 $flag 等导出），只把 getMCPConfigPath 指向
// 临时目录里不存在的路径。
vi.mock("@oh-my-pi/pi-utils", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getMCPConfigPath: (scope: "user" | "project", cwd: string) => join(cwd, `.omp-${scope}-missing.json`),
  };
});

// oauth-credentials 从 pi-ai 根 barrel 取两个运行时符号；真实 barrel 会静态拉入
// bun:sqlite（vitest node 环境不可用），这里只提供这两个符号的最小实现。
vi.mock("@oh-my-pi/pi-ai", () => ({
  REMOTE_REFRESH_SENTINEL: "__remote__",
  isDefinitiveOAuthFailure: (message: string) => /\binvalidated oauth token\b|oauth.*expired|invalid_grant/i.test(message),
  // thinking.ts（经 discovery/helpers → ../thinking）运行时需要的两个符号。
  Effort: {
    Minimal: "minimal",
    Low: "low",
    Medium: "medium",
    High: "high",
    XHigh: "xhigh",
    Max: "max",
  },
  THINKING_EFFORTS: ["minimal", "low", "medium", "high", "xhigh", "max"],
}));

// discovery/helpers → ../thinking 运行时导入 pi-agent-core 根 barrel；真实 barrel
// 静态拉入 agent-loop → compaction → pi-ai providers → dialect/*.md 资源，
// vitest/vite 无法解析 .md 导入。图中运行时只需要 ThinkingLevel 这一个常量。
vi.mock("@oh-my-pi/pi-agent-core", () => ({
  ThinkingLevel: {
    Inherit: "inherit",
    Off: "off",
    Minimal: "minimal",
    Low: "low",
    Medium: "medium",
    High: "high",
    XHigh: "xhigh",
    Max: "max",
  },
}));

// config-writer 运行时只从 ./config 取 validateServerConfig；而 mcp/config 经
// discovery barrel 静态拉入 session/modes/providers 整套 SDK（含 .md 资源导入，
// vite 无法解析）。测试不依赖校验细节，返回空错误列表即放行写入。
vi.mock("@oh-my-pi/pi-coding-agent/mcp/config", () => ({
  validateServerConfig: () => [],
}));

// oauth-flow 继承的 OAuthCallbackFlow 来自 pi-ai 子路径；真实实现内嵌
// `with { type: "text" }` 的 oauth.html 资源导入，vitest/vite 无法解析，
// 这里替换为空壳基类（测试不触达 OAuth 回调流程）。
vi.mock("@oh-my-pi/pi-ai/oauth/callback-server", () => ({
  OAuthCallbackFlow: class {},
}));

// mcp barrel 的 tool-bridge 运行时导入 normalizeSchemaForMCP；测试不触达
// schema 规范化，透传即可。
vi.mock("@oh-my-pi/pi-ai/utils/schema", () => ({
  normalizeSchemaForMCP: (schema: unknown) => schema,
}));

import { getMcpAuthStates } from "./mcp-auth.js";
import { mcpOAuthCredentialId } from "@oh-my-pi/pi-coding-agent/mcp/oauth-flow";

let tmpHome = "";
let dirs: string[] = [];
const homedirSpy = vi.spyOn(os, "homedir");

beforeEach(async () => {
  tmpHome = await mkdtemp(join(tmpdir(), "code-wave-mcp-auth-home-"));
  dirs.push(tmpHome);
  homedirSpy.mockReturnValue(tmpHome);
});

afterEach(async () => {
  // mockRestore 会把 spy 从 os 对象上摘除，后续 beforeEach 的 mockReturnValue
  // 失效；这里只清调用记录，保持 spy 安装。
  homedirSpy.mockClear();
  const cleanup = dirs;
  dirs = [];
  await Promise.all(cleanup.map((dir) => rm(dir, { recursive: true, force: true })));
});

type StoredCredential = {
  type: "oauth";
  access: string;
  refresh: string;
  expires: number;
  tokenUrl: string;
  clientId: string;
};

function makeAuthStorage(table: Record<string, StoredCredential>) {
  return { get: (id: string) => table[id] };
}

function makeCredential(expires: number, refresh = "r"): StoredCredential {
  return { type: "oauth", access: "a", refresh, expires, tokenUrl: "https://t", clientId: "c" };
}

function makeManager(status: "connected" | "disconnected" = "disconnected") {
  return {
    getConnectionStatus: vi.fn(() => status),
    // resolveServerForAuth 的兜底分支会在文件里找不到时查询 manager；
    // 未知服务器返回 undefined（真实 MCPManager 行为）而非抛错。
    getServerConfig: vi.fn(() => undefined),
    getSource: vi.fn(() => undefined),
  };
}

/** 在 <tmpHome>/.codewave/mcp.json 写入服务器配置，验证 resolveServerForAuth 命中该回写路径。 */
async function writeCodewaveConfig(servers: Record<string, unknown>) {
  await mkdir(join(tmpHome, ".codewave"), { recursive: true });
  await writeFile(join(tmpHome, ".codewave", "mcp.json"), JSON.stringify({ mcpServers: servers }), "utf8");
}

const SERVER_URL = "https://api.example.com/mcp";

describe("getMcpAuthStates", () => {
  it("omits stdio servers", async () => {
    await writeCodewaveConfig({
      tool: { type: "stdio", command: "npx", args: ["-y", "some-server"] },
    });
    const states = await getMcpAuthStates(["tool"], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({}),
      mcpManager: makeManager(),
    });
    expect(states).toEqual({});
  });

  it("omits http servers carrying their own Authorization header", async () => {
    await writeCodewaveConfig({
      gated: { type: "http", url: SERVER_URL, headers: { Authorization: "Bearer x" } },
    });
    const states = await getMcpAuthStates(["gated"], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({}),
      mcpManager: makeManager(),
    });
    expect(states).toEqual({});
  });

  it("reports unauthorized for a credential-less disconnected http server", async () => {
    await writeCodewaveConfig({
      open: { type: "http", url: SERVER_URL },
    });
    const states = await getMcpAuthStates(["open"], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({}),
      mcpManager: makeManager("disconnected"),
    });
    expect(states).toEqual({ open: "unauthorized" });
  });

  it("omits a credential-less server that is already connected", async () => {
    await writeCodewaveConfig({
      open: { type: "http", url: SERVER_URL },
    });
    const states = await getMcpAuthStates(["open"], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({}),
      mcpManager: makeManager("connected"),
    });
    expect(states).toEqual({});
  });

  it("reports authorized for a live credential with refresh material", async () => {
    const credentialId = mcpOAuthCredentialId(SERVER_URL);
    await writeCodewaveConfig({
      api: { type: "http", url: SERVER_URL },
    });
    const states = await getMcpAuthStates(["api"], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({ [credentialId]: makeCredential(Date.now() + 3_600_000) }),
      mcpManager: makeManager(),
    });
    expect(states).toEqual({ api: "authorized" });
  });

  it("reports expired when the access token expired and refresh is empty", async () => {
    const credentialId = mcpOAuthCredentialId(SERVER_URL);
    await writeCodewaveConfig({
      api: { type: "http", url: SERVER_URL },
    });
    const states = await getMcpAuthStates(["api"], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({ [credentialId]: makeCredential(Date.now() - 1_000, "") }),
      mcpManager: makeManager(),
    });
    expect(states).toEqual({ api: "expired" });
  });

  it("reports expired on an auth-rejected last failure while disconnected, authorized once connected", async () => {
    const credentialId = mcpOAuthCredentialId(SERVER_URL);
    await writeCodewaveConfig({
      api: { type: "http", url: SERVER_URL },
    });
    const storage = makeAuthStorage({ [credentialId]: makeCredential(Date.now() + 3_600_000) });
    const lastFailures = new Map([["api", "HTTP 401 Unauthorized"]]);
    const rejected = await getMcpAuthStates(["api"], {
      cwd: tmpHome,
      authStorage: storage,
      mcpManager: makeManager("disconnected"),
      lastFailures,
    });
    expect(rejected).toEqual({ api: "expired" });

    const connected = await getMcpAuthStates(["api"], {
      cwd: tmpHome,
      authStorage: storage,
      mcpManager: makeManager("connected"),
      lastFailures,
    });
    expect(connected).toEqual({ api: "authorized" });
  });

  it("reports expired when auth declares oauth but the credential is gone", async () => {
    await writeCodewaveConfig({
      api: { type: "http", url: SERVER_URL, auth: { type: "oauth", credentialId: "mcp_oauth:x" } },
    });
    const states = await getMcpAuthStates(["api"], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({}),
      mcpManager: makeManager(),
    });
    expect(states).toEqual({ api: "expired" });
  });

  it("ignores empty-string and non-string server names without throwing", async () => {
    await writeCodewaveConfig({});
    const states = await getMcpAuthStates(["", 42, null, undefined, "valid-but-unknown"] as unknown as string[], {
      cwd: tmpHome,
      authStorage: makeAuthStorage({}),
      mcpManager: makeManager(),
    });
    expect(states).toEqual({});
  });
});
