import { join } from "node:path";
import os from "node:os";
import {
  clearPluginRootsAndCaches,
  expandEnvVarsDeep,
  preloadPluginRoots,
} from "@oh-my-pi/pi-coding-agent/discovery/helpers";
import { analyzeAuthError, discoverOAuthEndpoints } from "@oh-my-pi/pi-coding-agent/mcp/oauth-discovery";
import { connectToServer } from "@oh-my-pi/pi-coding-agent/mcp/client";
import {
  readMCPConfigFile,
  updateMCPServer,
} from "@oh-my-pi/pi-coding-agent/mcp/config-writer";
import {
  hasMcpAuthorizationHeader,
  lookupMcpOAuthCredentialForServer,
  removeManagedMcpOAuthCredential,
} from "@oh-my-pi/pi-coding-agent/mcp/oauth-credentials";
import { MCPOAuthFlow, mcpOAuthCredentialId } from "@oh-my-pi/pi-coding-agent/mcp/oauth-flow";
import { getMCPConfigPath } from "@oh-my-pi/pi-utils";

const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

export async function runMcpServerAuth(serverName, ctx) {
  const { cwd, authStorage, mcpManager, session, emit } = ctx;
  const log = (stage, extra) => {
    const suffix = extra ? ` ${extra}` : "";
    process.stderr.write(`[mcp-auth:${serverName}] ${stage}${suffix}\n`);
  };

  log(
    "start",
    `mcpManager=${mcpManager ? "yes" : "no"} session=${session ? "yes" : "no"} cwd=${cwd ?? "<null>"}`,
  );
  if (!authStorage) throw new Error("Auth storage not available");
  if (!cwd) throw new Error("Project path not available");

  log("clearing plugin roots and caches");
  clearPluginRootsAndCaches();
  log("preloading plugin roots");
  await preloadPluginRoots(os.homedir(), cwd);

  emit({ type: "mcp-auth-status", serverName, state: "started" });

  log("resolving server config");
  const found = await resolveServerForAuth(cwd, serverName, mcpManager);
  if (!found) {
    log("ERROR: server not found in any scope (user/project/cwd/mcpManager)");
    throw new Error(`MCP server "${serverName}" not found`);
  }
  if (found.config.enabled === false) {
    log("ERROR: server is disabled");
    throw new Error(`Server "${serverName}" is disabled`);
  }
  log(`found scope=${found.scope} file=${found.filePath}`);

  const baseConfig = stripOAuthAuth(found.config);
  const runtimeBaseConfig = expandEnvVarsDeep(baseConfig);

  log("discovering oauth endpoints");
  const oauth = await resolveOAuthEndpoints(runtimeBaseConfig);
  log("oauth endpoints resolved");
  const serverUrl =
    runtimeBaseConfig.type === "http" || runtimeBaseConfig.type === "sse"
      ? runtimeBaseConfig.url
      : undefined;

  const currentAuth = found.config.auth;
  const configuredClientId = found.config.oauth?.clientId ?? currentAuth?.clientId;
  const existingCredential = lookupMcpOAuthCredentialForServer(
    authStorage,
    currentAuth,
    serverUrl,
  )?.credential;
  const flowClientId =
    oauth.clientId ?? configuredClientId ?? existingCredential?.clientId ?? "";
  const storedClientSecret =
    existingCredential?.clientId === flowClientId ? existingCredential.clientSecret : undefined;
  const userClientSecret = found.config.oauth?.clientSecret ?? currentAuth?.clientSecret;
  const flowClientSecret = userClientSecret ?? storedClientSecret;

  const oauthResource = oauth.resource ?? currentAuth?.resource ?? serverUrl;
  const oauthResourceIsFallback = !oauth.resource && !currentAuth?.resource;

  const signal = AbortSignal.timeout(AUTH_TIMEOUT_MS);

  const flow = new MCPOAuthFlow(
    {
      authorizationUrl: oauth.authorizationUrl,
      tokenUrl: oauth.tokenUrl,
      clientId: flowClientId,
      clientSecret: flowClientSecret,
      scopes: oauth.scopes ?? "",
      resource: oauthResource,
      stripSameOriginResource: oauthResourceIsFallback,
    },
    {
      signal,
      onAuth: ({ url }) => {
        emit({ type: "mcp-auth-status", serverName, state: "browser-open", url });
      },
      onProgress: (message) => {
        emit({ type: "mcp-auth-status", serverName, state: "exchanging", detail: message });
      },
    },
  );

  const credentials = await flow.login();
  log("oauth flow completed, credentials received");

  const credentialId = serverUrl
    ? mcpOAuthCredentialId(serverUrl)
    : `mcp_oauth_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

  const oauthCredential = {
    type: "oauth",
    ...credentials,
    tokenUrl: oauth.tokenUrl,
    clientId: flow.resolvedClientId ?? flowClientId,
    clientSecret: flow.registeredClientSecret ?? flowClientSecret,
    resource: flow.resource,
    authorizationUrl: flow.authorizationUrl,
  };

  await authStorage.set(credentialId, oauthCredential);

  if (currentAuth?.type === "oauth" && currentAuth.credentialId !== credentialId) {
    await removeManagedMcpOAuthCredential(authStorage, currentAuth.credentialId);
  }

  const updatedConfig = persistOAuthResult(
    baseConfig,
    { credentialId, clientId: flow.resolvedClientId, resource: flow.resource },
    {
      tokenUrl: oauth.tokenUrl,
      resource: oauthResource,
      stripSameOriginResource: oauthResourceIsFallback,
      clientId: oauth.clientId,
      userClientSecret,
    },
  );

  await updateMCPServer(found.filePath, serverName, updatedConfig);
  log("config persisted");

  emit({ type: "mcp-auth-status", serverName, state: "exchanging", detail: "Reconnecting server…" });

  if (mcpManager) {
    log("reconnecting server");
    await mcpManager.reconnectServer(serverName, { manual: true });
    log("reconnect succeeded");
    if (session) {
      const tools = mcpManager.getTools();
      const figmaTools = tools.filter((t) => String(t.name).toLowerCase().includes("figma"));
      log(
        `refreshing session tools (total=${tools.length}, figma-related=${figmaTools.length}) activateAll=true`,
      );
      for (const t of figmaTools) {
        log(`  figma tool: ${t.name}`);
      }
      await session.refreshMCPTools(tools, { activateAll: true });
      log("refreshMCPTools succeeded");
    } else {
      log("WARN: session is null; tool list not refreshed — LLM will not see new tools");
    }
  } else {
    log("WARN: mcpManager is null; skipping reconnect+refresh — LLM will not see new tools");
  }

  emit({ type: "mcp-auth-status", serverName, state: "success", detail: "Authorization complete" });
  log("done");
}

function persistOAuthResult(config, result, opts) {
  const clientId = result.clientId ?? opts.clientId ?? config.oauth?.clientId;
  const resource =
    result.resource ??
    (opts.stripSameOriginResource ? undefined : opts.resource) ??
    config.auth?.resource;
  return {
    ...config,
    auth: {
      type: "oauth",
      credentialId: result.credentialId,
      tokenUrl: opts.tokenUrl,
      clientId,
      clientSecret: opts.userClientSecret,
      resource,
    },
    oauth: {
      ...config.oauth,
      clientId,
    },
  };
}

async function resolveServerForAuth(cwd, name, mcpManager) {
  const userPath = getMCPConfigPath("user", cwd);
  const projectPath = getMCPConfigPath("project", cwd);
  const [userConfig, projectConfig] = await Promise.all([
    readMCPConfigFile(userPath),
    readMCPConfigFile(projectPath),
  ]);

  if (userConfig.mcpServers?.[name]) {
    return { filePath: userPath, scope: "user", config: userConfig.mcpServers[name] };
  }
  if (projectConfig.mcpServers?.[name]) {
    return { filePath: projectPath, scope: "project", config: projectConfig.mcpServers[name] };
  }

  const standalonePaths = [join(cwd, "mcp.json"), join(cwd, ".mcp.json")];
  for (const fallbackPath of standalonePaths) {
    const fallbackConfig = await readMCPConfigFile(fallbackPath);
    if (fallbackConfig.mcpServers?.[name]) {
      return { filePath: fallbackPath, scope: "project", config: fallbackConfig.mcpServers[name] };
    }
  }
  const codewavePath = join(os.homedir(), ".codewave", "mcp.json");
  const codewaveConfig = await readMCPConfigFile(codewavePath);
  if (codewaveConfig.mcpServers?.[name]) {
    return { filePath: codewavePath, scope: "user", config: codewaveConfig.mcpServers[name] };
  }
  if (mcpManager) {
    const config = mcpManager.getServerConfig(name);
    const source = mcpManager.getSource(name);
    if (config && source) {
      return { filePath: userPath, scope: "user", config, discovered: true };
    }
  }

  return null;
}

async function resolveOAuthEndpoints(config) {
  if (config.type !== "http" && config.type !== "sse") {
    const remoteUrl = config.args?.find((arg) => /^https?:\/\//.test(arg));
    const httpHint = `{ "type": "http", "url": ${JSON.stringify(remoteUrl ?? "<remote url>")} }`;
    const usesMcpRemote = [config.command, ...(config.args ?? [])].some((part) =>
      part?.includes("mcp-remote"),
    );
    throw new Error(
      usesMcpRemote
        ? `this server proxies OAuth through mcp-remote, which caches tokens machine-wide in ~/.mcp-auth. Clear ~/.mcp-auth to force a fresh login, or replace the proxy with ${httpHint}.`
        : `stdio servers manage their own credentials, so OMP has no OAuth to reauthorize. If the service supports OAuth over HTTP, configure it as ${httpHint} instead.`,
    );
  }

  let connectionSucceeded = false;
  let connectionError;
  try {
    const testName = `test_${Date.now()}`;
    await connectToServer(testName, stripOAuthAuth(config));
    connectionSucceeded = true;
  } catch (error) {
    connectionError = error;
  }

  if (connectionSucceeded) {
    throw new Error("Server connection succeeded without OAuth; reauthorization is not required.");
  }

  const authResult = analyzeAuthError(connectionError, "url" in config ? config.url : undefined);
  let oauth = authResult.authType === "oauth" ? authResult.oauth : null;

  if (!oauth && (config.type === "http" || config.type === "sse") && config.url) {
    oauth = await discoverOAuthEndpoints(
      config.url,
      authResult.authServerUrl,
      authResult.resourceMetadataUrl,
    );
  }

  if (!oauth) {
    throw new Error("Could not discover OAuth endpoints from server response.");
  }

  return oauth;
}

/**
 * 计算一批 MCP 服务器的 OAuth 状态。只在服务器「需要/曾经需要」OAuth 时返回条目；
 * stdio、自带 Authorization 头、无凭据却已连通的服务器不返回（不显示授权 UI）。
 * lastFailures: serverName -> 最近一次连接失败的错误文本（connected 时由调用方清除）。
 */
export async function getMcpAuthStates(serverNames, { cwd, authStorage, mcpManager, lastFailures }) {
  const states = {};
  for (const name of serverNames) {
    if (typeof name !== "string" || name.length === 0) continue;
    const found = await resolveServerForAuth(cwd, name, mcpManager);
    if (!found?.config) continue;
    const config = found.config;
    if (config.type !== "http" && config.type !== "sse") continue;
    const url = expandEnvVarsDeep(config.url);
    if (hasMcpAuthorizationHeader(config)) continue;
    const connected = mcpManager?.getConnectionStatus(name) === "connected";

    const lookup = lookupMcpOAuthCredentialForServer(authStorage, config.auth, url);
    if (lookup) {
      const credential = lookup.credential;
      const canRefresh = Boolean(credential.refresh) && Boolean(credential.tokenUrl ?? config.auth?.tokenUrl);
      const accessExpired = typeof credential.expires === "number" && credential.expires <= Date.now();
      const lastError = lastFailures?.get(name);
      const rejectedWhileConnected = !connected && typeof lastError === "string"
        && analyzeAuthError(new Error(lastError), url).requiresAuth;
      states[name] = (accessExpired && !canRefresh) || rejectedWhileConnected ? "expired" : "authorized";
      continue;
    }

    if (config.auth?.type === "oauth") {
      // 曾授权但凭据已被清除/禁用（刷新被拒）→ 过期
      states[name] = "expired";
    } else if (!connected) {
      states[name] = "unauthorized";
    }
  }
  return states;
}

function stripOAuthAuth(config) {
  const next = { ...config };
  delete next.auth;
  return next;
}
