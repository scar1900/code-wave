export const BUILTIN_BROWSER_USE_NAME: "browser-use";

export type BuiltinMcpServer = {
  name: string;
  enabled: boolean;
  transport: string;
  command: string;
  args: string[];
  env: Record<string, string>;
};

export function buildBuiltinBrowserUseServer(
  browserUseConfigDir: string,
): BuiltinMcpServer;

/**
 * Appends the built-in browser-use MCP server to a server list.
 * Returns the input unchanged (same reference) when the server must not be
 * injected: items is not an array, the managed config dir is missing/empty,
 * uvx is unavailable, or the list already contains a browser-use entry
 * (user-defined entries always win).
 */
export function appendBuiltinMcpServers<T>(
  items: T,
  options: {
    browserUseConfigDir?: string | undefined;
    uvxAvailable?: boolean | undefined;
  },
): T extends readonly unknown[] ? (T[number] | BuiltinMcpServer)[] : T;
