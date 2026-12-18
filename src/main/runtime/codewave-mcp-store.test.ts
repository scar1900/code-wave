import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CodewaveMcpStore } from "./codewave-mcp-store";

describe("CodewaveMcpStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      dirs.map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it("returns empty list when mcp.json does not exist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const store = new CodewaveMcpStore(join(dir, "mcp.json"));
    await expect(store.listServers()).resolves.toEqual([]);
  });

  it("returns empty list when mcp.json has no mcpServers key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(filePath, JSON.stringify({}), "utf8");
    const store = new CodewaveMcpStore(filePath);
    await expect(store.listServers()).resolves.toEqual([]);
  });

  it("lists servers with enabled defaulting to true", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({
        mcpServers: {
          figma: {
            type: "stdio",
            command: "npx",
            args: ["-y", "@anthropic/figma-mcp-server"],
            enabled: true,
          },
          "my-api": {
            type: "streamable",
            url: "https://mcp.example.com",
            enabled: false,
          },
          "no-enabled-field": {
            type: "stdio",
            command: "node",
          },
        },
      }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    const servers = await store.listServers();
    expect(servers).toHaveLength(3);
    const byName = Object.fromEntries(servers.map((s) => [s.name, s]));
    expect(byName.figma).toEqual({
      name: "figma",
      enabled: true,
      type: "stdio",
      command: "npx",
    });
    expect(byName["my-api"]).toEqual({
      name: "my-api",
      enabled: false,
      type: "streamable",
      url: "https://mcp.example.com",
    });
    expect(byName["no-enabled-field"]).toEqual({
      name: "no-enabled-field",
      enabled: true,
      type: "stdio",
      command: "node",
    });
  });

  it("updates enabled field and preserves other config", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({
        mcpServers: {
          figma: {
            type: "stdio",
            command: "npx",
            args: ["-y", "figma-mcp"],
            env: { KEY: "secret" },
            enabled: true,
          },
        },
      }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    await store.setEnabled("figma", false);

    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers.figma.enabled).toBe(false);
    expect(raw.mcpServers.figma.command).toBe("npx");
    expect(raw.mcpServers.figma.args).toEqual(["-y", "figma-mcp"]);
    expect(raw.mcpServers.figma.env).toEqual({ KEY: "secret" });
  });

  it("sets enabled=true when server had no enabled field", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({
        mcpServers: {
          "no-field": { type: "stdio", command: "node" },
        },
      }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    await store.setEnabled("no-field", false);
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers["no-field"].enabled).toBe(false);
  });

  it("throws when setting enabled on unknown server", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({ mcpServers: { existing: { type: "stdio", command: "node" } } }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    await expect(store.setEnabled("nonexistent", true)).rejects.toThrow();
  });

  it("creates the file and mcpServers object when setting enabled on missing file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    const store = new CodewaveMcpStore(filePath);
    await store.setEnabled("new-server", true);
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers["new-server"]).toEqual({ enabled: true });
  });

  it("handles malformed JSON gracefully", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(filePath, "{ not valid json }", "utf8");
    const store = new CodewaveMcpStore(filePath);
    await expect(store.listServers()).resolves.toEqual([]);
  });

  it("throws when setting enabled on malformed JSON file instead of overwriting", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    const originalContent = "{ not valid json }";
    await writeFile(filePath, originalContent, "utf8");
    const store = new CodewaveMcpStore(filePath);
    await expect(store.setEnabled("any-server", true)).rejects.toThrow();
    // Verify file content was NOT overwritten
    const after = await readFile(filePath, "utf8");
    expect(after).toBe(originalContent);
  });
  it("ensureServer creates new entry in existing config, preserving existing servers", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({
        mcpServers: { existing: { type: "stdio", command: "node" } },
      }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    await store.ensureServer("new-server", {
      type: "stdio",
      command: "npx",
      args: ["-y", "new-server"],
    });
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers.existing).toEqual({ type: "stdio", command: "node" });
    expect(raw.mcpServers["new-server"]).toEqual({
      type: "stdio",
      command: "npx",
      args: ["-y", "new-server"],
      enabled: true,
    });
  });

  it("ensureServer preserves existing enabled when upserting", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({
        mcpServers: {
          existing: {
            type: "stdio",
            command: "old-command",
            args: ["old-arg"],
            enabled: false,
          },
        },
      }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    await store.ensureServer("existing", {
      command: "new-command",
      args: ["new-arg"],
    });
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers.existing.enabled).toBe(false);
    expect(raw.mcpServers.existing.command).toBe("new-command");
    expect(raw.mcpServers.existing.args).toEqual(["new-arg"]);
  });

  it("ensureServer creates file and mcpServers when file does not exist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "missing", "mcp.json");
    const store = new CodewaveMcpStore(filePath);
    await store.ensureServer("new-server", { command: "node", args: ["server.js"] });
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers["new-server"]).toEqual({
      command: "node",
      args: ["server.js"],
      enabled: true,
    });
  });

  it("removeServer removes entry and preserves others", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({
        mcpServers: {
          a: { type: "stdio", command: "a" },
          b: { type: "stdio", command: "b" },
        },
      }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    await store.removeServer("a");
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers.a).toBeUndefined();
    expect(raw.mcpServers.b).toEqual({ type: "stdio", command: "b" });
  });

  it("removeServer drops mcpServers key when last server removed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    await writeFile(
      filePath,
      JSON.stringify({ mcpServers: { only: { type: "stdio", command: "node" } } }),
      "utf8",
    );
    const store = new CodewaveMcpStore(filePath);
    await store.removeServer("only");
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    expect(raw.mcpServers).toBeUndefined();
  });

  it("removeServer no-ops when server does not exist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codewave-mcp-"));
    dirs.push(dir);
    const filePath = join(dir, "mcp.json");
    const originalContent = JSON.stringify({
      mcpServers: { a: { type: "stdio", command: "node" } },
    });
    await writeFile(filePath, originalContent, "utf8");
    const store = new CodewaveMcpStore(filePath);
    await store.removeServer("b");
    expect(await readFile(filePath, "utf8")).toBe(originalContent);
  });

});
