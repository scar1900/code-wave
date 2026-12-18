import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  MarketplaceManager,
  getInstalledPluginsRegistryPath,
  getMarketplacesCacheDir,
  getMarketplacesRegistryPath,
  getPluginsCacheDir,
  parsePluginId,
} from "@oh-my-pi/pi-coding-agent/extensibility/plugins/marketplace";
import { clearPluginRootsAndCaches } from "@oh-my-pi/pi-coding-agent/discovery/helpers";
import { loadAllMCPConfigs } from "@oh-my-pi/pi-coding-agent/mcp";
import { removeMCPServer } from "@oh-my-pi/pi-coding-agent/mcp/config-writer";
import { getMCPConfigPath } from "@oh-my-pi/pi-utils";
import { createDefaultMarketplaceInitializer } from "./default-marketplace-init.ts";

// oh-my-pi SDK 的默认 marketplace source
const DEFAULT_MARKETPLACE_SOURCE = "anthropics/claude-plugins-official";

const manager = new MarketplaceManager({
  marketplacesRegistryPath: getMarketplacesRegistryPath(),
  installedRegistryPath: getInstalledPluginsRegistryPath(),
  projectInstalledRegistryPath: undefined,
  marketplacesCacheDir: getMarketplacesCacheDir(),
  pluginsCacheDir: getPluginsCacheDir(),
  clearPluginRootsCache: clearPluginRootsAndCaches,
});

const defaultMarketplaceInitializer = createDefaultMarketplaceInitializer({
  registryPath: getMarketplacesRegistryPath(),
  defaultMarketplaceSource: DEFAULT_MARKETPLACE_SOURCE,
  pathExists: existsSync,
  addMarketplace: (source) => manager.addMarketplace(source),
  logError: (detail) => {
    process.stderr.write(`[market-worker] failed to add default marketplace: ${detail}\n`);
  },
});

const lineReader = createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

process.on("uncaughtException", (err) => {
  process.stderr.write(`[market-worker FATAL] ${err.stack}\n`);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  const detail = reason instanceof Error ? reason.message : String(reason);
  process.stderr.write(`[market-worker UNHANDLED REJECTION] ${detail}\n`);
});

lineReader.on("line", async (line) => {
  if (!line.trim()) return;
  try {
    const message = JSON.parse(line);
    await handleMessage(message);
  } catch (error) {
    process.stderr.write(`[market-worker] dispatch error: ${formatError(error)}\n`);
  }
});

async function ensureInitialized() {
  return defaultMarketplaceInitializer.ensureInitialized();
}

async function handleMessage(message) {
  const { defaultMarketplaceName, initError } = await ensureInitialized();

  const { id, method, params = {} } = message;

  try {
    if (method === "listMarketplaces") {
      const entries = await manager.listMarketplaces();
      if (entries.length === 0 && initError) {
        respondError(id, initError);
        return;
      }
      respond(id, {
        marketplaces: entries.map((entry) => ({
          name: entry.name,
          sourceType: entry.sourceType,
          sourceUri: entry.sourceUri,
          isDefault: entry.name === defaultMarketplaceName,
        })),
      });
      return;
    }

    if (method === "listPlugins") {
      const { projectPath } = params;
      const plugins = await buildPluginList(projectPath);
      respond(id, { plugins });
      return;
    }

    if (method === "installPlugin") {
      const { pluginId } = params;
      const parsed = parsePluginId(pluginId);
      if (!parsed) throw new Error(`Invalid plugin ID: ${pluginId}`);
      await manager.installPlugin(parsed.name, parsed.marketplace, { scope: "user" });
      respond(id, {});
      return;
    }

    if (method === "uninstallPlugin") {
      const { pluginId, projectPath } = params;
      const installPath = await findInstalledPluginInstallPath(pluginId);
      const mcpServerNames = installPath
        ? await readInstalledPluginMcpServers(installPath)
        : [];

      await manager.uninstallPlugin(pluginId, "user");

      const removedMcpServers = [];
      for (const serverName of mcpServerNames) {
        const userRemoved = await removeMcpServerFromScope(serverName, "user", projectPath);
        let projectRemoved = false;
        if (projectPath) {
          projectRemoved = await removeMcpServerFromScope(serverName, "project", projectPath);
        }
        if (userRemoved || projectRemoved) {
          removedMcpServers.push(serverName);
        }
      }

      respond(id, { mcpServerNames: [...mcpServerNames], removedMcpServers });
      return;
    }

    if (method === "setPluginEnabled") {
      const { pluginId, enabled } = params;
      await manager.setPluginEnabled(pluginId, enabled, "user");
      respond(id, {});
      return;
    }

    if (method === "addMarketplace") {
      const { source } = params;
      const entry = await manager.addMarketplace(source);
      respond(id, { name: entry.name });
      return;
    }

    if (method === "removeMarketplace") {
      const { name } = params;
      await manager.removeMarketplace(name);
      respond(id, {});
      return;
    }

    if (method === "refreshMarketplaces") {
      const entries = await manager.listMarketplaces();
      const updated = [];
      for (const entry of entries) {
        try {
          await manager.updateMarketplace(entry.name);
          updated.push(entry.name);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          process.stderr.write(`[market-worker] refresh ${entry.name} failed: ${detail}\n`);
        }
      }
      respond(id, { updated });
      return;
    }

    if (method === "shutdown") {
      respond(id, {});
      process.exit(0);
    }

    throw new Error(`Unknown method: ${method}`);
  } catch (error) {
    respondError(id, error instanceof Error ? error.message : String(error));
  }
}

async function buildPluginList(projectPath) {
  const mcpConfigs = projectPath
    ? await loadAllMCPConfigs(projectPath)
    : { configs: {} };
  const authByServer = {};
  for (const [name, config] of Object.entries(mcpConfigs.configs)) {
    authByServer[name] = config.auth?.type === "oauth" ? "authorized" : "unauthorized";
  }

  const marketplaces = await manager.listMarketplaces();
  const installedSummaries = await manager.listInstalledPlugins();

  const installedById = new Map();
  for (const summary of installedSummaries) {
    const first = summary.entries[0];
    const mcpServers = first ? await readInstalledPluginMcpServers(first.installPath) : [];
    const mcpServerAuth = {};
    for (const serverName of mcpServers) {
      mcpServerAuth[serverName] = authByServer[serverName] ?? "unauthorized";
    }
    installedById.set(summary.id, {
      enabled: first?.enabled !== false,
      mcpServers,
      mcpServerAuth,
    });
  }

  const plugins = [];
  for (const marketplace of marketplaces) {
    const available = await manager.listAvailablePlugins(marketplace.name);
    for (const entry of available) {
      const pluginId = `${entry.name}@${marketplace.name}`;
      const installedPlugin = installedById.get(pluginId);
      const installed = Boolean(installedPlugin);
      plugins.push({
        id: pluginId,
        name: entry.name,
        marketplace: marketplace.name,
        description: entry.description,
        version: entry.version,
        author: entry.author,
        homepage: entry.homepage,
        repository: entry.repository,
        license: entry.license,
        keywords: entry.keywords,
        category: entry.category,
        tags: entry.tags,
        ...(installedPlugin && installedPlugin.mcpServers.length > 0
          ? { mcpServers: installedPlugin.mcpServers }
          : {}),
        ...(installedPlugin && Object.keys(installedPlugin.mcpServerAuth).length > 0
          ? { mcpServerAuth: installedPlugin.mcpServerAuth }
          : {}),
        installed,
        ...(installedPlugin ? { enabled: installedPlugin.enabled } : {}),
      });
      installedById.delete(pluginId);
    }
  }

  // 保留已安装但不在任何 catalog 中的插件（源被删除后仍可卸载）
  for (const [pluginId, installedPlugin] of installedById) {
    const parsed = parsePluginId(pluginId);
    if (!parsed) continue;
    plugins.push({
      id: pluginId,
      name: parsed.name,
      marketplace: parsed.marketplace,
      installed: true,
      enabled: installedPlugin.enabled,
      ...(installedPlugin.mcpServers.length > 0
        ? { mcpServers: installedPlugin.mcpServers }
        : {}),
      ...(Object.keys(installedPlugin.mcpServerAuth).length > 0
        ? { mcpServerAuth: installedPlugin.mcpServerAuth }
        : {}),
    });
  }

  return plugins;
}

async function findInstalledPluginInstallPath(pluginId) {
  const summaries = await manager.listInstalledPlugins();
  const summary = summaries.find((s) => s.id === pluginId);
  const first = summary?.entries?.[0];
  return first && typeof first.installPath === "string"
    ? first.installPath
    : null;
}

async function removeMcpServerFromScope(serverName, scope, cwd) {
  try {
    await removeMCPServer(getMCPConfigPath(scope, cwd ?? ""), serverName);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // Only log unexpected errors; "not found" is expected when the plugin
    // never contributed a config to this scope.
    if (!/not found/i.test(detail)) {
      process.stderr.write(
        `[market-worker] failed to remove MCP server "${serverName}" from ${scope} config: ${detail}\n`,
      );
    }
    return false;
  }
}

async function readInstalledPluginMcpServers(installPath) {
  const configPaths = [join(installPath, ".mcp.json"), join(installPath, "mcp.json")];
  const serverNames = new Set();

  for (const configPath of configPaths) {
    try {
      if (!existsSync(configPath)) continue;
      const parsed = JSON.parse(readFileSync(configPath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const mcpServers = parsed.mcpServers;
      if (!mcpServers || typeof mcpServers !== "object" || Array.isArray(mcpServers)) continue;
      for (const serverName of Object.keys(mcpServers)) {
        if (serverName.trim()) {
          serverNames.add(serverName);
        }
      }
    } catch {
      // ignore invalid MCP config; marketplace UI can still manage install state
    }
  }

  return [...serverNames];
}

function formatError(error) {
  return error instanceof Error ? error.stack ?? error.message : String(error);
}

function respond(id, result) {
  process.stdout.write(`${JSON.stringify({ kind: "response", id, ok: true, result })}\n`);
}

function respondError(id, error) {
  process.stdout.write(`${JSON.stringify({ kind: "response", id, ok: false, error })}\n`);
}
