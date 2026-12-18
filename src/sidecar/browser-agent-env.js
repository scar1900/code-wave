/**
 * Browser-use MCP model injection (plan §4.1).
 *
 * Holds the in-memory browser agent runtime triple (apiKey/baseUrl/model)
 * resolved at bootstrapProject and merges it into the browser-use MCP server
 * env at loadMcp time. Plain JS, zero SDK imports — pure logic, testable.
 *
 * Credentials never persist to disk: mcp.json only stores static env such as
 * BROWSER_USE_CONFIG_DIR; the runtime triple lives in sidecar process memory
 * (matching the "keys only in Keychain" policy).
 */

let browserAgentRuntime = null; // {apiKey?: string, baseUrl?: string, model?: string} | null

export function setBrowserAgentRuntime(rt) {
  browserAgentRuntime = rt ?? null;
}

export function getBrowserAgentRuntime() {
  return browserAgentRuntime;
}

/**
 * Merge the browser agent runtime into MCP servers (post-transformMcpServers).
 *
 * Returns the servers array unchanged when no runtime is set — direct
 * browser-use tools still work; retry_with_browser_use_agent then reports
 * no API key. With a runtime, returns a new array where only the
 * `browser-use` entry is rebuilt with env merged as
 * {...env, OPENAI_API_KEY?, OPENAI_BASE_URL?, BROWSER_USE_LLM_MODEL?};
 * missing runtime fields are omitted. Other servers keep their object
 * identity, and an existing BROWSER_USE_CONFIG_DIR is never overwritten
 * (the runtime triple never contains that key).
 */
export function mergeBrowserAgentEnv(servers) {
  if (!Array.isArray(servers)) return servers;
  if (!browserAgentRuntime) return servers;
  const { apiKey, baseUrl, model } = browserAgentRuntime;
  return servers.map((server) => {
    if (!server || server.name !== "browser-use") return server;
    return {
      ...server,
      env: {
        ...server.env,
        ...(apiKey ? { OPENAI_API_KEY: apiKey } : {}),
        ...(baseUrl ? { OPENAI_BASE_URL: baseUrl } : {}),
        ...(model ? { BROWSER_USE_LLM_MODEL: model } : {}),
      },
    };
  });
}
