import { describe, expect, it } from "vitest";
import { IPC_CHANNELS } from "./ipc";

describe("MCP IPC channels", () => {
  it("exposes mcpGetServers channel constant", () => {
    expect(IPC_CHANNELS.mcpGetServers).toBe("mcp:get-servers");
  });

  it("exposes mcpSetServerEnabled channel constant", () => {
    expect(IPC_CHANNELS.mcpSetServerEnabled).toBe("mcp:set-server-enabled");
  });
});
