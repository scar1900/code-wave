/**
 * Built-in MCP servers synthesized by the sidecar (independent of
 * ~/.codewave/mcp.json).
 *
 * Code Wave ships the browser-use MCP server with every session: the MCP
 * loader appends it to whatever the user's mcp.json defines unless the user
 * already declared a `browser-use` entry themselves (user config wins).
 * Plain JS, zero SDK imports — pure logic, testable.
 */

/** Canonical name of the built-in browser-use MCP server. */
export const BUILTIN_BROWSER_USE_NAME = "browser-use";

/**
 * Build the built-in browser-use MCP server entry (stdio via uvx).
 *
 * BROWSER_USE_CONFIG_DIR points the server at the app-managed config dir
 * (<userData>/browseruse-config). The runtime API triple (apiKey/baseUrl/
 * model) is merged later by mergeBrowserAgentEnv and never carries that key,
 * so it survives untouched.
 */
export function buildBuiltinBrowserUseServer(browserUseConfigDir) {
  return {
    name: BUILTIN_BROWSER_USE_NAME,
    enabled: true,
    transport: "stdio",
    command: "uvx",
    args: ["--from", "browser-use[cli]", "browser-use", "--mcp"],
    env: { BROWSER_USE_CONFIG_DIR: browserUseConfigDir },
  };
}

/**
 * Append the built-in MCP servers to a transformed items array.
 *
 * Returns the SAME array reference (no-op) when: items is not an array, no
 * BROWSER_USE_CONFIG_DIR is configured, uvx is not available, or a
 * `browser-use` entry already exists (user-defined or legacy — it wins).
 * Otherwise returns a new array with the built-in browser-use server
 * appended after the user's entries.
 */
export function appendBuiltinMcpServers(items, { browserUseConfigDir, uvxAvailable }) {
  if (!Array.isArray(items)) return items;
  if (!browserUseConfigDir) return items;
  if (uvxAvailable !== true) return items;
  if (items.some((server) => server && server.name === BUILTIN_BROWSER_USE_NAME)) {
    return items;
  }
  return [...items, buildBuiltinBrowserUseServer(browserUseConfigDir)];
}
