import { describe, expect, it } from "vitest";
import {
  BUILTIN_BROWSER_USE_NAME,
  appendBuiltinMcpServers,
  buildBuiltinBrowserUseServer,
} from "./builtin-mcp-servers.js";

type McpServerFixture = { name: string; enabled?: boolean; env?: Record<string, string> };

describe("appendBuiltinMcpServers", () => {
  it("appends the built-in browser-use server when eligible", () => {
    const servers: McpServerFixture[] = [{ name: "figma", env: { FIGMA_KEY: "f" } }];

    const result = appendBuiltinMcpServers(servers, {
      browserUseConfigDir: "/tmp/browseruse-config",
      uvxAvailable: true,
    });

    expect(result).not.toBe(servers);
    expect(result).toEqual([
      { name: "figma", env: { FIGMA_KEY: "f" } },
      {
        name: "browser-use",
        enabled: true,
        transport: "stdio",
        command: "uvx",
        args: ["--from", "browser-use[cli]", "browser-use", "--mcp"],
        env: { BROWSER_USE_CONFIG_DIR: "/tmp/browseruse-config" },
      },
    ]);
    expect(result[1].name).toBe(BUILTIN_BROWSER_USE_NAME);
  });

  it("returns the same array when a browser-use entry already exists", () => {
    const servers: McpServerFixture[] = [
      { name: BUILTIN_BROWSER_USE_NAME, env: { BROWSER_USE_CONFIG_DIR: "user" } },
    ];

    expect(
      appendBuiltinMcpServers(servers, {
        browserUseConfigDir: "/tmp/browseruse-config",
        uvxAvailable: true,
      }),
    ).toBe(servers);
  });

  it("returns the same array when uvx is not available", () => {
    const servers: McpServerFixture[] = [{ name: "figma", env: {} }];

    expect(
      appendBuiltinMcpServers(servers, {
        browserUseConfigDir: "/tmp/browseruse-config",
        uvxAvailable: false,
      }),
    ).toBe(servers);
  });

  it("returns the same array when browserUseConfigDir is undefined", () => {
    const servers: McpServerFixture[] = [{ name: "figma", env: {} }];

    expect(
      appendBuiltinMcpServers(servers, {
        browserUseConfigDir: undefined,
        uvxAvailable: true,
      }),
    ).toBe(servers);
  });

  it("returns the same array when browserUseConfigDir is empty", () => {
    const servers: McpServerFixture[] = [{ name: "figma", env: {} }];

    expect(
      appendBuiltinMcpServers(servers, {
        browserUseConfigDir: "",
        uvxAvailable: true,
      }),
    ).toBe(servers);
  });

  it("returns the same value when items is not an array", () => {
    expect(
      appendBuiltinMcpServers(null, {
        browserUseConfigDir: "/tmp/browseruse-config",
        uvxAvailable: true,
      }),
    ).toBeNull();
    expect(
      appendBuiltinMcpServers("nope", {
        browserUseConfigDir: "/tmp/browseruse-config",
        uvxAvailable: true,
      }),
    ).toBe("nope");
  });
});

describe("buildBuiltinBrowserUseServer", () => {
  it("carries the config dir through env", () => {
    expect(buildBuiltinBrowserUseServer("/tmp/browseruse-config").env).toEqual({
      BROWSER_USE_CONFIG_DIR: "/tmp/browseruse-config",
    });
  });
});
