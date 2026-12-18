import type { McpServerAuthState } from "@shared/contracts/ipc";

/** 发起一次 MCP 服务器 OAuth 授权（浏览器登录 → 换取令牌 → 回写配置并重连）。 */
export function runMcpServerAuth(
  serverName: string,
  ctx: {
    cwd: string;
    authStorage: unknown;
    mcpManager: unknown;
    session: unknown;
    emit: (event: {
      type: "mcp-auth-status";
      serverName: string;
      state: "started" | "browser-open" | "exchanging" | "success" | "error";
      url?: string;
      detail?: string;
    }) => void;
  },
): Promise<void>;

/**
 * 计算一批 MCP 服务器的 OAuth 状态。只在服务器「需要/曾经需要」OAuth 时返回
 * 条目；stdio、自带 Authorization 头、无凭据却已连通的服务器不返回。
 */
export function getMcpAuthStates(
  serverNames: string[],
  ctx: {
    cwd: string;
    authStorage: { get: (credentialId: string) => unknown };
    mcpManager?: unknown;
    lastFailures?: Map<string, string>;
  },
): Promise<Record<string, McpServerAuthState>>;
