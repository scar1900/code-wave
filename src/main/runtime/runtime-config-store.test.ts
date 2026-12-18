import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RuntimeConfigStore } from "./runtime-config-store";
import type { GlobalRuntimeConfigDocument } from "@shared/types/provider";

describe("RuntimeConfigStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      dirs.map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it("returns null for a project with no saved config", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const store = new RuntimeConfigStore(join(dir, "runtime-config.json"));

    await expect(store.getProjectConfig("/tmp/project-a")).resolves.toBeNull();
  });

  it("persists and reloads project provider config", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await store.saveProjectConfig("/tmp/project-a", {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.5",
      displayName: "gpt-5.5",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "openai:/tmp/project-a",
    });

    const reloaded = new RuntimeConfigStore(filePath);
    await expect(reloaded.getProjectConfig("/tmp/project-a")).resolves.toEqual({
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.5",
      displayName: "gpt-5.5",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "openai:/tmp/project-a",
    });
  });

  it("normalizes a malformed document to an empty projects map", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(filePath, JSON.stringify({ version: 99 }), "utf8");

    const store = new RuntimeConfigStore(filePath);

    await expect(store.getProjectConfig("/tmp/project-a")).resolves.toBeNull();
  });

  it("writes versioned json to disk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await store.saveProjectConfig("/tmp/project-a", {
      provider: "anthropic",
      baseUrl: "",
      model: "claude-sonnet",
      displayName: "claude-sonnet",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "anthropic:/tmp/project-a",
    });

    const document = JSON.parse(await readFile(filePath, "utf8")) as {
      version: number;
      providers: unknown[];
    };

    expect(document.version).toBe(2);
    expect(document.providers.length).toBe(1);
  });

  it("applies migration defaults to a legacy record missing the new fields", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        projects: {
          "/tmp/legacy": {
            provider: "openai",
            baseUrl: "https://api.openai.com/v1",
            model: "gpt-5.5",
            credentialAccount: "openai:/tmp/legacy",
          },
        },
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);
    const config = await store.getProjectConfig("/tmp/legacy");

    expect(config).toEqual({
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.5",
      displayName: "gpt-5.5",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "openai:/tmp/legacy",
    });
  });

  it("round-trips a fully configured record with routing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await store.saveProjectConfig("/tmp/project-a", {
      provider: "anthropic",
      baseUrl: "",
      model: "claude-sonnet-4",
      displayName: "Claude Sonnet 4",
      contextSize: 200000,
      defaultThinkingLevel: "high",
      routing: {
        enabled: true,
        roles: {
          smol: {
            modelId: "claude-haiku-4",
            displayName: "Haiku",
            contextSize: 200000,
            thinkingLevel: "off",
          },
        },
      },
      credentialAccount: "anthropic:/tmp/project-a",
    });

    const reloaded = new RuntimeConfigStore(filePath);
    await expect(
      reloaded.getProjectConfig("/tmp/project-a"),
    ).resolves.toEqual({
      provider: "anthropic",
      baseUrl: "",
      model: "claude-sonnet-4",
      displayName: "Claude Sonnet 4",
      contextSize: 200000,
      defaultThinkingLevel: "high",
      credentialAccount: "anthropic:/tmp/project-a",
    });
  });

  it("returns an empty version-2 global document when the file is missing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const store = new RuntimeConfigStore(join(dir, "runtime-config.json"));

    await expect(store.getGlobalConfig()).resolves.toEqual({
      version: 2,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      contextCompression: { autoThreshold: 0.8 },
      projectMemory: { enabled: true },
    });
  });

  it("migrates the legacy project-scoped document into one global provider instance", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        projects: {
          "/tmp/legacy": {
            provider: "openai-compatible",
            baseUrl: "https://proxy.example/v1",
            model: "deepseek-chat",
            displayName: "DeepSeek Chat",
            contextSize: 64000,
            defaultThinkingLevel: "high",
            routing: {
              enabled: true,
              roles: {
                smol: {
                  modelId: "deepseek-chat-lite",
                  displayName: "Lite",
                  contextSize: 32000,
                  thinkingLevel: "low",
                },
              },
            },
            credentialAccount: "openai-compatible:/tmp/legacy",
          },
        },
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);

    await expect(store.getGlobalConfig("/tmp/legacy")).resolves.toEqual({
      version: 2,
      providers: [
        {
          id: "legacy-openai-compatible-1",
          type: "openai-compatible",
          label: "openai-compatible",
          baseUrl: "https://proxy.example/v1",
          credentialAccount: "openai-compatible:/tmp/legacy",
          models: [
            {
              id: "model-deepseek-chat",
              modelName: "deepseek-chat",
              modelLabel: "DeepSeek Chat",
              contextSize: 64000,
              defaultThinkingLevel: "high",
            },
          ],
        },
      ],
      activeModelRef: {
        providerId: "legacy-openai-compatible-1",
        modelId: "model-deepseek-chat",
      },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      contextCompression: { autoThreshold: 0.8 },
      projectMemory: { enabled: true },
    });
  });

  it("merges project configs into the existing global directory without wiping other providers or routing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await store.saveGlobalConfig({
      version: 2,
      providers: [],
      activeModelRef: null,
      routing: {
        assignments: {
          smol: { providerId: "placeholder", modelId: "placeholder" },
        },
      },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
      contextCompression: { autoThreshold: 0.8 },
    });

    await store.saveProjectConfig("/tmp/project-a", {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.5",
      displayName: "GPT 5.5",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "openai:/tmp/project-a",
    });

    await store.saveProjectConfig("/tmp/project-b", {
      provider: "anthropic",
      baseUrl: "",
      model: "claude-sonnet-4",
      displayName: "Claude Sonnet 4",
      contextSize: 200000,
      defaultThinkingLevel: "high",
      credentialAccount: "anthropic:/tmp/project-b",
    });

    await store.saveProjectConfig("/tmp/project-a", {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.6",
      displayName: "GPT 5.6",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "openai:/tmp/project-a",
    });

    const global = await store.getGlobalConfig();

    expect(global.providers).toHaveLength(2);
    expect(global.providers.find((p) => p.id === "project--tmp-project-b")).toEqual({
      id: "project--tmp-project-b",
      type: "anthropic",
      label: "anthropic",
      baseUrl: "",
      credentialAccount: "anthropic:/tmp/project-b",
      models: [
        {
          id: "model-claude-sonnet-4",
          modelName: "claude-sonnet-4",
          modelLabel: "Claude Sonnet 4",
          contextSize: 200000,
          defaultThinkingLevel: "high",
        },
      ],
    });
    expect(global.providers.find((p) => p.id === "project--tmp-project-a")).toEqual({
      id: "project--tmp-project-a",
      type: "openai",
      label: "openai",
      baseUrl: "https://api.openai.com/v1",
      credentialAccount: "openai:/tmp/project-a",
      models: [
        {
          id: "model-gpt-5.6",
          modelName: "gpt-5.6",
          modelLabel: "GPT 5.6",
          contextSize: 200000,
          defaultThinkingLevel: "medium",
        },
      ],
    });
    expect(global.activeModelRef).toEqual({
      providerId: "project--tmp-project-a",
      modelId: "model-gpt-5.6",
    });
    expect(global.routing).toEqual({
      assignments: {
        smol: { providerId: "placeholder", modelId: "placeholder" },
      },
    });
  });

  it("migrates legacy headroom config to contextCompression", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);
    await store.saveGlobalConfig({
      version: 2,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
      headroom: { enabled: true, autoThreshold: 0.7 },
    } as unknown as GlobalRuntimeConfigDocument);

    const config = await store.getContextCompressionConfig("/any");
    expect(config).toEqual({ autoThreshold: 0.7 });
  });

  it("round-trips appendOnlyContext through contextCompression config", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await store.setContextCompressionConfig("/any", {
      autoThreshold: 0.8,
      appendOnlyContext: true,
    });
    await expect(store.getContextCompressionConfig("/any")).resolves.toEqual({
      autoThreshold: 0.8,
      appendOnlyContext: true,
    });

    await store.setContextCompressionConfig("/any", { autoThreshold: 0.7 });
    const config = await store.getContextCompressionConfig("/any");
    expect(config.autoThreshold).toBe(0.7);
    expect(config.appendOnlyContext).toBeUndefined();
  });

  it("ignores a non-true appendOnlyContext value when parsing a version-2 document", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8, appendOnlyContext: "on" },
        projectMemory: { enabled: true },
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);
    const config = await store.getContextCompressionConfig("/any");
    expect(config).toEqual({ autoThreshold: 0.8 });
  });

  it("defaults missing maxParallelSubagents to 3 when reading a version-2 document", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        contextCompression: { autoThreshold: 0.8 },
        projectMemory: { enabled: true },
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);
    const config = await store.getGlobalConfig();
    expect(config.maxParallelSubagents).toBe(3);
  });

  it("round-trips maxParallelSubagents through save and load", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await store.saveGlobalConfig({
      version: 2,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 8,
      contextCompression: { autoThreshold: 0.8 },
      projectMemory: { enabled: true },
    });

    await expect(store.getGlobalConfig()).resolves.toMatchObject({
      maxParallelSubagents: 8,
    });
  });

  it("parses builtin skill toggles from a version-2 document", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        projectMemory: { enabled: true },
        builtinSkillToggles: {
          "-tmp-project-a": {
            "api-codegen": true,
          },
        },
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);

    await expect(store.getGlobalConfig()).resolves.toMatchObject({
      builtinSkillToggles: {
        "-tmp-project-a": {
          "api-codegen": true,
        },
      },
    });
  });

  it("preserves builtin skill toggles when saveProjectConfig rewrites a provider", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await store.saveGlobalConfig({
      version: 2,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      contextCompression: { autoThreshold: 0.8 },
      projectMemory: { enabled: true },
      builtinSkillToggles: {
        "-tmp-project-a": {
          "api-codegen": true,
        },
      },
    });

    await store.saveProjectConfig("/tmp/project-a", {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.5",
      displayName: "GPT 5.5",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "openai:/tmp/project-a",
    });

    await expect(store.getGlobalConfig()).resolves.toMatchObject({
      builtinSkillToggles: {
        "-tmp-project-a": {
          "api-codegen": true,
        },
      },
    });
  });

  it("includes default projectMemory in an empty document and round-trips set and get", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    const store = new RuntimeConfigStore(filePath);

    await expect(store.getProjectMemoryConfig("/tmp/project-a")).resolves.toEqual(
      { enabled: true },
    );

    await store.setProjectMemoryConfig("/tmp/project-a", { enabled: false });
    await expect(
      store.getProjectMemoryConfig("/tmp/project-a"),
    ).resolves.toEqual({ enabled: false });

    // 重建 provider 时保留 projectMemory。
    await store.saveProjectConfig("/tmp/project-a", {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.5",
      displayName: "GPT 5.5",
      contextSize: 200000,
      defaultThinkingLevel: "medium",
      credentialAccount: "openai:/tmp/project-a",
    });
    await expect(
      store.getProjectMemoryConfig("/tmp/project-a"),
    ).resolves.toEqual({ enabled: false });
  });

  it("falls back to enabled projectMemory when the value is not a valid object", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        projectMemory: "on",
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);
    await expect(store.getProjectMemoryConfig("/any")).resolves.toEqual({
      enabled: true,
    });
  });

  it("falls back to enabled projectMemory when the field is missing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);
    await expect(store.getProjectMemoryConfig("/any")).resolves.toEqual({
      enabled: true,
    });
  });

  it("keeps a disabled projectMemory when the persisted value is valid", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-runtime-config-"));
    dirs.push(dir);
    const filePath = join(dir, "runtime-config.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        projectMemory: { enabled: false },
      }),
      "utf8",
    );

    const store = new RuntimeConfigStore(filePath);
    await expect(store.getProjectMemoryConfig("/any")).resolves.toEqual({
      enabled: false,
    });
  });
});
