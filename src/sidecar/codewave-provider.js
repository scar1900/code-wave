/**
 * Code Wave Custom MCP & Skill Provider
 *
 * Registers a "codewave" provider for both the `mcps` and `skills`
 * capabilities. Reads from ~/.codewave/ (global) and .codewave/ (project).
 *
 * This module is imported for its side effect: importing it registers the
 * providers with the SDK capability registry. Import it before the SDK
 * discovers MCP/skills (i.e., at the top of src/sidecar/index.js).
 */
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import * as fs from "node:fs";
import { registerProvider } from "@oh-my-pi/pi-coding-agent/capability";
import { mcpCapability } from "@oh-my-pi/pi-coding-agent/capability/mcp";
import { skillCapability } from "@oh-my-pi/pi-coding-agent/capability/skill";
import {
  createSourceMeta,
  expandEnvVarsDeep,
  scanSkillsFromDir,
} from "@oh-my-pi/pi-coding-agent/discovery/helpers";
import {
  appendBuiltinMcpServers,
  BUILTIN_BROWSER_USE_NAME,
} from "./builtin-mcp-servers.js";
import { mergeBrowserAgentEnv } from "./browser-agent-env.js";
import { tryParseJson } from "@oh-my-pi/pi-utils";
const PROVIDER_ID = "codewave";
const DISPLAY_NAME = "Code Wave";
const PRIORITY = 80;

/**
 * Transform raw mcpServers record into canonical MCPServer[].
 * Skips entries with enabled === false (sidecar should not connect to them).
 */
function transformMcpServers(rawServers, source) {
  const servers = [];
  if (!rawServers || typeof rawServers !== "object") return servers;
  for (const [name, config] of Object.entries(rawServers)) {
    if (!config || typeof config !== "object") continue;
    if (config.enabled === false) continue;
    const server = {
      name,
      enabled: config.enabled !== false,
      timeout: typeof config.timeout === "number" ? config.timeout : undefined,
      command: typeof config.command === "string" ? config.command : undefined,
      args: Array.isArray(config.args) ? config.args : undefined,
      env: config.env && typeof config.env === "object" ? config.env : undefined,
      cwd: typeof config.cwd === "string" ? config.cwd : undefined,
      url: typeof config.url === "string" ? config.url : undefined,
      headers: config.headers && typeof config.headers === "object" ? config.headers : undefined,
      auth: config.auth,
      oauth: config.oauth,
      transport: typeof config.type === "string" ? config.type : undefined,
      _source: source,
    };
    if (server.command) server.command = expandEnvVarsDeep(server.command);
    if (server.args) server.args = expandEnvVarsDeep(server.args);
    if (server.env) server.env = expandEnvVarsDeep(server.env);
    if (server.cwd) server.cwd = expandEnvVarsDeep(server.cwd);
    if (server.url) server.url = expandEnvVarsDeep(server.url);
    if (server.headers) server.headers = expandEnvVarsDeep(server.headers);
    if (server.auth) server.auth = expandEnvVarsDeep(server.auth);
    if (server.oauth) server.oauth = expandEnvVarsDeep(server.oauth);
    servers.push(server);
  }
  return servers;
}

async function loadMcpConfig(filePath, level) {
  const items = [];
  const warnings = [];
  let content;
  try {
    content = await fs.promises.readFile(filePath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") {
      warnings.push(`Failed to read ${filePath}: ${String(error)}`);
    }
    return { items, warnings };
  }
  const config = tryParseJson(content);
  if (!config) {
    warnings.push(`Failed to parse JSON in ${filePath}`);
    return { items, warnings };
  }
  const source = createSourceMeta(PROVIDER_ID, filePath, level);
  const servers = transformMcpServers(config.mcpServers, source);
  items.push(...servers);
  return { items, warnings };
}

// =============================================================================
// MCP Provider — reads ~/.codewave/mcp.json (global only; project-level is a
// non-goal per spec — file layout reserved, not read).
// =============================================================================

let uvxAvailableCache;

/** 探测 uvx 是否可用(缓存;spawnSync 在命令缺失时 status 为 null 而非抛错)。 */
function isUvxAvailable() {
  if (uvxAvailableCache === undefined) {
    try {
      uvxAvailableCache = spawnSync("uvx", ["--version"], { timeout: 10_000 }).status === 0;
    } catch {
      uvxAvailableCache = false;
    }
  }
  return uvxAvailableCache;
}

async function loadMcp(ctx) {
  const globalPath = path.join(ctx.home, ".codewave", "mcp.json");
  const result = await loadMcpConfig(globalPath, "user");
  const items = appendBuiltinMcpServers(result.items, {
    browserUseConfigDir: process.env.CODEWAVE_BROWSERUSE_CONFIG_DIR,
    uvxAvailable: isUvxAvailable(),
  });
  // 内置 server 由 loadCapability 补充 providerName,这里补 _source 与文件条目一致。
  const builtin = items.find((s) => s && s.name === BUILTIN_BROWSER_USE_NAME && !s._source);
  if (builtin) builtin._source = createSourceMeta(PROVIDER_ID, "builtin://browser-use", "user");
  return {
    items: mergeBrowserAgentEnv(items),
    warnings: result.warnings.length > 0 ? result.warnings : undefined,
  };
}

registerProvider(mcpCapability.id, {
  id: PROVIDER_ID,
  displayName: DISPLAY_NAME,
  description: "Load MCP servers from ~/.codewave/mcp.json (Code Wave global config)",
  priority: PRIORITY,
  load: loadMcp,
});
// =============================================================================
// Skill Provider — scans ~/.codewave/skills/<name>/SKILL.md and
// .codewave/skills/<name>/SKILL.md (Agent Skills standard layout).
// Reuses the SDK's scanSkillsFromDir helper so directory + symlink layouts,
// frontmatter parsing, enabled/disabled, and deterministic ordering all match
// the other providers (claude, codex, github, …).
// =============================================================================

async function loadSkills(ctx) {
  const items = [];
  const warnings = [];

  const globalDir = path.join(ctx.home, ".codewave", "skills");
  const globalResult = await scanSkillsFromDir(ctx, {
    dir: globalDir,
    providerId: PROVIDER_ID,
    level: "user",
  });
  items.push(...globalResult.items);
  warnings.push(...(globalResult.warnings ?? []));

  const projectDir = path.join(ctx.cwd, ".codewave", "skills");
  const projectResult = await scanSkillsFromDir(ctx, {
    dir: projectDir,
    providerId: PROVIDER_ID,
    level: "project",
  });
  items.push(...projectResult.items);
  warnings.push(...(projectResult.warnings ?? []));

  return {
    items,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

registerProvider(skillCapability.id, {
  id: PROVIDER_ID,
  displayName: DISPLAY_NAME,
  description: "Load skills from ~/.codewave/skills/ and .codewave/skills/ (Code Wave custom skills)",
  priority: PRIORITY,
  load: loadSkills,
});
