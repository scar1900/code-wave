import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { McpServerEntry } from "@shared/contracts/ipc";

type RawMcpServer = {
  type?: string;
  command?: string;
  url?: string;
  enabled?: boolean;
  [key: string]: unknown;
};

type RawMcpConfig = {
  mcpServers?: Record<string, RawMcpServer>;
};

export class CodewaveMcpStore {
  constructor(private readonly filePath: string) {}

  async listServers(): Promise<McpServerEntry[]> {
    let config: RawMcpConfig | null;
    try {
      config = await this.read();
    } catch {
      return [];
    }
    if (!config?.mcpServers) return [];
    const entries: McpServerEntry[] = [];
    for (const [name, server] of Object.entries(config.mcpServers)) {
      if (!server || typeof server !== "object") continue;
      entries.push({
        name,
        enabled: server.enabled !== false,
        type: typeof server.type === "string" ? server.type : "stdio",
        command: typeof server.command === "string" ? server.command : undefined,
        url: typeof server.url === "string" ? server.url : undefined,
      });
    }
    return entries;
  }

  async setEnabled(serverName: string, enabled: boolean): Promise<void> {
    const config = await this.read();
    if (config === null) {
      // File does not exist — create it with the new server
      const fresh: RawMcpConfig = { mcpServers: { [serverName]: { enabled } } };
      await this.write(fresh);
      return;
    }
    if (!config.mcpServers || !config.mcpServers[serverName]) {
      throw new Error(`MCP server "${serverName}" not found in ${this.filePath}`);
    }
    config.mcpServers[serverName].enabled = enabled;
    await this.write(config);
  }
  async ensureServer(
    name: string,
    server: {
      type?: string;
      command?: string;
      args?: string[];
      url?: string;
      env?: Record<string, string>;
    },
  ): Promise<void> {
    const config = await this.read();
    const existing = config?.mcpServers?.[name];
    const entry: Record<string, unknown> = {
      ...(typeof existing === "object" && existing !== null ? existing : {}),
      ...server,
      enabled:
        typeof existing === "object" && existing !== null && "enabled" in existing
          ? (existing as Record<string, unknown>).enabled
          : true,
    };
    const mcpServers = { ...(config?.mcpServers ?? {}), [name]: entry };
    await this.write({ ...(config ?? {}), mcpServers });
  }

  async removeServer(name: string): Promise<void> {
    const config = await this.read();
    if (!config?.mcpServers) return;
    if (!(name in config.mcpServers)) return;
    delete config.mcpServers[name];
    if (Object.keys(config.mcpServers).length === 0) {
      delete (config as { mcpServers?: unknown }).mcpServers;
    }
    await this.write(config);
  }

  private async read(): Promise<RawMcpConfig | null> {
    let content: string;
    try {
      content = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const parsed = JSON.parse(content) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Invalid MCP config in ${this.filePath}: expected a JSON object`);
    }
    return parsed as RawMcpConfig;
  }

  private async write(config: RawMcpConfig): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(config, null, 2), "utf8");
  }
}
