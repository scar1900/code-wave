import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { tmpdir } from "node:os";
describe("sidecar bootstrap", () => {
  it("boots an OpenAI-compatible runtime without module import failures", async () => {
    const result = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn("bun", ["src/sidecar/index.js"], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      child.once("error", reject);
      child.once("exit", (code) => {
        resolve({ code, stdout, stderr });
      });

      child.stdin.write(
        `${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-sidecar-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-a",
                  runtimeProviderKey: "cw:provider-a",
                  type: "openai-compatible",
                  label: "Provider A",
                  baseUrl: "https://example.com/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-custom",
                      modelName: "custom-model",
                      modelLabel: "Custom",
                      contextSize: 200000,
                      defaultThinkingLevel: "medium",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-a", modelId: "model-custom" },
              routing: { assignments: {} },
            },
          },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          id: "2",
          method: "shutdownRuntime",
          params: {},
        })}\n`,
      );
      child.stdin.end();
    });

    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("FATAL");
    expect(result.stderr).not.toContain("UNHANDLED REJECTION");
    expect(result.stdout).toContain('"ok":true');
    expect(result.stdout).toContain('"runtimeState":"ready"');
  });

  it("boots with routing enabled and a default thinking level", async () => {
    const result = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn("bun", ["src/sidecar/index.js"], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      child.once("error", reject);
      child.once("exit", (code) => {
        resolve({ code, stdout, stderr });
      });

      child.stdin.write(
        `${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-sidecar-routing-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-a",
                  runtimeProviderKey: "cw:provider-a",
                  type: "openai-compatible",
                  label: "Provider A",
                  baseUrl: "https://example.com/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-main",
                      modelName: "main-model",
                      modelLabel: "Main",
                      contextSize: 200000,
                      defaultThinkingLevel: "high",
                    },
                    {
                      id: "model-smol",
                      modelName: "smol-model",
                      modelLabel: "Smol",
                      contextSize: 32000,
                      defaultThinkingLevel: "off",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-a", modelId: "model-main" },
              routing: {
                assignments: {
                  smol: { providerId: "provider-a", modelId: "model-smol" },
                },
              },
            },
          },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          id: "2",
          method: "shutdownRuntime",
          params: {},
        })}\n`,
      );
      child.stdin.end();
    });

    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("FATAL");
    expect(result.stderr).not.toContain("UNHANDLED REJECTION");
    expect(result.stdout).toContain('"runtimeState":"ready"');
  });

  it("returns a structured restore-failed error for a missing session file", async () => {
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn("bun", ["src/sidecar/index.js"], {
          cwd: process.cwd(),
          stdio: ["pipe", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (chunk) => {
          stdout += chunk.toString();
        });
        child.stderr.on("data", (chunk) => {
          stderr += chunk.toString();
        });

        child.once("error", reject);
        child.once("exit", (code) => resolve({ code, stdout, stderr }));

        child.stdin.write(
          `${JSON.stringify({
            id: "1",
            method: "bootstrapProject",
            params: {
              projectId: "project-a",
              projectPath: "/tmp/code-wave-restore-test",
              restoreSessionFile: "/tmp/missing-session.jsonl",
              runtimeConfig: {
                providers: [
                  {
                    id: "provider-a",
                    runtimeProviderKey: "cw:provider-a",
                    type: "openai-compatible",
                    label: "Provider A",
                    baseUrl: "https://example.com/v1",
                    apiKey: "test-key",
                    models: [
                      {
                        id: "model-custom",
                        modelName: "custom-model",
                        modelLabel: "Custom",
                        contextSize: 200000,
                        defaultThinkingLevel: "medium",
                      },
                    ],
                  },
                ],
                activeModelRef: { providerId: "provider-a", modelId: "model-custom" },
                routing: { assignments: {} },
              },
            },
          })}\n`,
        );
        child.stdin.end();
      },
    );

    expect(result.stdout).toContain('"ok":false');
    expect(result.stdout).toContain('"reason":"restore-failed"');
  });

  it("accepts a sendPrompt with a thinking override without crashing", async () => {
    const result = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn("bun", ["src/sidecar/index.js"], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      child.once("error", reject);
      child.once("exit", (code) => {
        resolve({ code, stdout, stderr });
      });

      child.stdin.write(
        `${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-sidecar-override-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-a",
                  runtimeProviderKey: "cw:provider-a",
                  type: "openai-compatible",
                  label: "Provider A",
                  baseUrl: "https://example.com/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-main",
                      modelName: "main-model",
                      modelLabel: "Main",
                      contextSize: 200000,
                      defaultThinkingLevel: "medium",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-a", modelId: "model-main" },
              routing: { assignments: {} },
            },
          },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          id: "2",
          method: "sendPrompt",
          params: {
            agentId: "default",
            input: "hi",
            thinkingLevel: "low",
          },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          id: "3",
          method: "shutdownRuntime",
          params: {},
        })}\n`,
      );
      child.stdin.end();
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('"ok":true');
  });

  it("switches the active model through the new setActiveModelRef request", async () => {
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn("bun", ["src/sidecar/index.js"], {
          cwd: process.cwd(),
          stdio: ["pipe", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (chunk) => {
          stdout += chunk.toString();
        });
        child.stderr.on("data", (chunk) => {
          stderr += chunk.toString();
        });
        child.once("error", reject);
        child.once("exit", (code) => resolve({ code, stdout, stderr }));

        child.stdin.write(`${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-model-switch-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-a",
                  runtimeProviderKey: "cw:provider-a",
                  type: "openai-compatible",
                  label: "Provider A",
                  baseUrl: "https://example.com/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-main",
                      modelName: "main-model",
                      modelLabel: "Main",
                      contextSize: 200000,
                      defaultThinkingLevel: "medium",
                    },
                    {
                      id: "model-slow",
                      modelName: "slow-model",
                      modelLabel: "Slow",
                      contextSize: 32000,
                      defaultThinkingLevel: "high",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-a", modelId: "model-main" },
              routing: { assignments: {} },
            },
          },
        })}\n`);
        child.stdin.write(`${JSON.stringify({
          id: "2",
          method: "setActiveModelRef",
          params: {
            activeModelRef: { providerId: "provider-a", modelId: "model-slow" },
          },
        })}\n`);
        child.stdin.write(`${JSON.stringify({ id: "3", method: "shutdownRuntime", params: {} })}\n`);
        child.stdin.end();
      },
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('"switched":true');
  });
  it("boots with builtin skill toggles and a temp bundled-skill directory", async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), "code-wave-sidecar-builtin-"));
    await mkdir(join(resourcesDir, "builtin-skills", "init-harness"), { recursive: true });
    await writeFile(
      join(resourcesDir, "builtin-skills", "manifest.json"),
      JSON.stringify({
        version: 1,
        skills: [{ id: "init-harness", scope: "system", dir: "init-harness" }],
      }),
      "utf8",
    );
    await writeFile(
      join(resourcesDir, "builtin-skills", "init-harness", "SKILL.md"),
      "---\nname: init-harness\ndescription: init harness\n---\n# Init Harness\n",
      "utf8",
    );

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn("bun", ["src/sidecar/index.js"], {
          cwd: process.cwd(),
          stdio: ["pipe", "pipe", "pipe"],
          env: {
            ...process.env,
            CODEWAVE_RESOURCES_PATH: resourcesDir,
          },
        });

        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
        child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
        child.once("error", reject);
        child.once("exit", (code) => resolve({ code, stdout, stderr }));

        child.stdin.write(`${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-builtin-sidecar-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-a",
                  runtimeProviderKey: "cw:provider-a",
                  type: "openai-compatible",
                  label: "Provider A",
                  baseUrl: "https://example.com/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-custom",
                      modelName: "custom-model",
                      modelLabel: "Custom",
                      contextSize: 200000,
                      defaultThinkingLevel: "medium",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-a", modelId: "model-custom" },
              routing: { assignments: {} },
              mainAgentOrchestrator: true,
              maxParallelSubagents: 3,
              contextCompression: { autoThreshold: 0.8 },
            },
            builtinSkillToggles: {},
          },
        })}\n`);
        child.stdin.write(`${JSON.stringify({ id: "2", method: "shutdownRuntime", params: {} })}\n`);
        child.stdin.end();
      },
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('"ok":true');
  });

  it("boots with a required skill fixture and the skill-gate extension loaded", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "code-wave-sidecar-skill-gate-"));
    const requiredSkillDir = join(projectDir, ".codewave", "skills", "required");
    await mkdir(requiredSkillDir, { recursive: true });
    await writeFile(
      join(requiredSkillDir, "SKILL.md"),
      "---\nname: required\ndescription: always-apply skill\nalwaysApply: true\n---\n# Required skill body\n",
      "utf8",
    );
    await writeFile(
      join(projectDir, "AGENTS.md"),
      "# Project agents file\n",
      "utf8",
    );

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn("bun", ["src/sidecar/index.js"], {
          cwd: process.cwd(),
          stdio: ["pipe", "pipe", "pipe"],
          env: { ...process.env },
        });

        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
        child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
        child.once("error", reject);
        child.once("exit", (code) => resolve({ code, stdout, stderr }));

        child.stdin.write(`${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: projectDir,
            runtimeConfig: {
              providers: [
                {
                  id: "provider-a",
                  runtimeProviderKey: "cw:provider-a",
                  type: "openai-compatible",
                  label: "Provider A",
                  baseUrl: "https://example.com/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-custom",
                      modelName: "custom-model",
                      modelLabel: "Custom",
                      contextSize: 200000,
                      defaultThinkingLevel: "medium",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-a", modelId: "model-custom" },
              routing: { assignments: {} },
              mainAgentOrchestrator: true,
              maxParallelSubagents: 3,
              contextCompression: { autoThreshold: 0.8 },
            },
            builtinSkillToggles: {},
          },
        })}
`,
      );
      child.stdin.write(`${JSON.stringify({ id: "2", method: "shutdownRuntime", params: {} })}\n`);
        child.stdin.end();
      },
    );

    // Real-time skill-state delivery during session_start is intentionally not
    // guaranteed: createAgentSession fires session_start before this listener is
    // registered. The extension still writes the ledger entry, and parser tests
    // cover replay. This integration test only proves the sidecar boots cleanly
    // with the skill-gate extension loaded and a required skill present.
    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("FATAL");
    expect(result.stderr).not.toContain("UNHANDLED REJECTION");
    expect(result.stdout).toContain('"ok":true');
    expect(result.stdout).toContain('"runtimeState":"ready"');
  });

  it("surfaces enabled marketplace plugin skills in the composer catalog", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "code-wave-sidecar-marketplace-"));
    const pluginRoot = join(homeDir, "plugins", "demo-plugin");
    const disabledPluginRoot = join(homeDir, "plugins", "disabled-plugin");
    const enabledSkillDir = join(pluginRoot, "skills", "marketplace-demo");
    const disabledSkillDir = join(disabledPluginRoot, "skills", "disabled-demo");
    await mkdir(enabledSkillDir, { recursive: true });
    await mkdir(disabledSkillDir, { recursive: true });
    await mkdir(join(homeDir, ".omp", "plugins"), { recursive: true });
    await writeFile(
      join(homeDir, ".omp", "plugins", "installed_plugins.json"),
      JSON.stringify({
        version: 2,
        plugins: {
          "demo@claude-plugins-official": [
            {
              scope: "user",
              installPath: pluginRoot,
              version: "1.0.0",
              enabled: true,
            },
          ],
          "disabled-demo@claude-plugins-official": [
            {
              scope: "user",
              installPath: disabledPluginRoot,
              version: "1.0.0",
              enabled: false,
            },
          ],
        },
      }),
      "utf8",
    );
    await writeFile(
      join(enabledSkillDir, "SKILL.md"),
      "---\nname: marketplace-demo\ndescription: Marketplace demo skill\n---\n# Marketplace Demo\n",
      "utf8",
    );
    await writeFile(
      join(disabledSkillDir, "SKILL.md"),
      "---\nname: disabled-demo\ndescription: Disabled demo skill\n---\n# Disabled Demo\n",
      "utf8",
    );

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn("bun", ["src/sidecar/index.js"], {
          cwd: process.cwd(),
          stdio: ["pipe", "pipe", "pipe"],
          env: { ...process.env, HOME: homeDir },
        });

        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
        child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
        child.once("error", reject);
        child.once("exit", (code) => resolve({ code, stdout, stderr }));

        child.stdin.write(`${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-marketplace-catalog-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-a",
                  runtimeProviderKey: "cw:provider-a",
                  type: "openai-compatible",
                  label: "Provider A",
                  baseUrl: "https://example.com/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-custom",
                      modelName: "custom-model",
                      modelLabel: "Custom",
                      contextSize: 200000,
                      defaultThinkingLevel: "medium",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-a", modelId: "model-custom" },
              routing: { assignments: {} },
              mainAgentOrchestrator: true,
              maxParallelSubagents: 3,
              contextCompression: { autoThreshold: 0.8 },
            },
            builtinSkillToggles: {},
            externalSkillProviders: {},
          },
        })}\n`);
        child.stdin.write(
          `${JSON.stringify({ id: "2", method: "getComposerCatalog", params: {} })}\n`,
        );
        child.stdin.write(
          `${JSON.stringify({ id: "3", method: "shutdownRuntime", params: {} })}\n`,
        );
        child.stdin.end();
      },
    );

    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("FATAL");
    expect(result.stderr).not.toContain("UNHANDLED REJECTION");

    type SidecarResponse = {
      kind: string;
      id: string;
      ok?: boolean;
      result?: {
        slashCommands?: Array<{
          name: string;
          source?: string;
          availability?: string;
          description?: string;
        }>;
      };
    };
    const responses = result.stdout
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as SidecarResponse)
      .filter((msg) => msg.kind === "response");
    const catalog = responses.find((msg) => msg.id === "2");
    if (!catalog || catalog.ok !== true || !catalog.result) {
      throw new Error(`catalog response missing: ${JSON.stringify(catalog)}`);
    }
    const slashCommands = catalog.result.slashCommands ?? [];
    const names = slashCommands.map((c) => c.name);
    expect(names).toContain("skill:marketplace-demo");
    expect(names).not.toContain("skill:disabled-demo");
    const demo = slashCommands.find((c) => c.name === "skill:marketplace-demo");
    if (!demo) {
      throw new Error("skill:marketplace-demo missing from catalog");
    }
    expect(demo).toMatchObject({ source: "skill", availability: "available" });
    expect(demo.description).toBe("Marketplace demo skill");
  });

  it("boots an OpenCode Go runtime whose model is missing from the bundled catalog", async () => {
    const result = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn("bun", ["src/sidecar/index.js"], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.once("error", reject);
      child.once("exit", (code) => resolve({ code, stdout, stderr }));

      child.stdin.write(
        `${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-opencode-go-catalog-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-go",
                  runtimeProviderKey: "cw:provider-go",
                  type: "opencode-go",
                  label: "OpenCode Go",
                  baseUrl: "https://opencode.ai/zen/go/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-flash",
                      modelName: "qwen3.8-flash",
                      modelLabel: "Qwen Flash",
                      contextSize: 128000,
                      defaultThinkingLevel: "medium",
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-go", modelId: "model-flash" },
              routing: { assignments: {} },
              mainAgentOrchestrator: true,
              maxParallelSubagents: 3,
              contextCompression: { autoThreshold: 0.8 },
            },
          },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          id: "2",
          method: "shutdownRuntime",
          params: {},
        })}\n`,
      );
      child.stdin.end();
    });

    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("Unable to clone catalog model");
    expect(result.stderr).not.toContain("FATAL");
    expect(result.stdout).toContain('"ok":true');
    expect(result.stdout).toContain('"runtimeState":"ready"');
  });

  it("boots an OpenCode Go runtime with an api-routed anthropic model", async () => {
    const result = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn("bun", ["src/sidecar/index.js"], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.once("error", reject);
      child.once("exit", (code) => resolve({ code, stdout, stderr }));

      child.stdin.write(
        `${JSON.stringify({
          id: "1",
          method: "bootstrapProject",
          params: {
            projectPath: "/tmp/code-wave-opencode-go-api-routed-test",
            runtimeConfig: {
              providers: [
                {
                  id: "provider-go",
                  runtimeProviderKey: "cw:provider-go",
                  type: "opencode-go",
                  label: "OpenCode Go",
                  baseUrl: "https://opencode.ai/zen/go/v1",
                  apiKey: "test-key",
                  models: [
                    {
                      id: "model-flash",
                      modelName: "qwen3.8-flash",
                      modelLabel: "Qwen Flash",
                      contextSize: 128000,
                      defaultThinkingLevel: "medium",
                      api: "anthropic-messages",
                      maxTokens: 32768,
                    },
                  ],
                },
              ],
              activeModelRef: { providerId: "provider-go", modelId: "model-flash" },
              routing: { assignments: {} },
              mainAgentOrchestrator: true,
              maxParallelSubagents: 3,
              contextCompression: { autoThreshold: 0.8 },
            },
          },
        })}\n`,
      );
      child.stdin.write(
        `${JSON.stringify({
          id: "2",
          method: "shutdownRuntime",
          params: {},
        })}\n`,
      );
      child.stdin.end();
    });

    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("Unable to clone catalog model");
    expect(result.stderr).not.toContain("FATAL");
    expect(result.stdout).toContain('"ok":true');
    expect(result.stdout).toContain('"runtimeState":"ready"');
  });

  it(
    "persists an image turn as a codewave-image-turn custom entry",
    async () => {
      const home = await mkdtemp(join(tmpdir(), "code-wave-sidecar-image-turn-home-"));
      const projectDir = await mkdtemp(join(tmpdir(), "code-wave-sidecar-image-turn-"));
      const child = spawn("bun", ["src/sidecar/index.js"], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, HOME: home },
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      const exited = new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) => resolve(code));
      });

      // sidecar 以 NDJSON 输出；逐行解析，等待指定 id 的 response 信封。
      // 事件驱动：stdout 的 data 与子进程 exit 都是真实信号，不引入挂钟计时器
      // （超时由 vitest 的用例 timeout 兜底）。
      const findResponse = (id: string): Record<string, unknown> | null => {
        for (const line of stdout.split("\n")) {
          if (!line.trim()) {
            continue;
          }
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (parsed.id === id && parsed.kind === "response") {
            return parsed;
          }
        }
        return null;
      };

      const waitForResponse = (id: string) => {
        const buffered = findResponse(id);
        if (buffered) {
          return Promise.resolve(buffered);
        }
        const settled = Promise.withResolvers<Record<string, unknown>>();
        function cleanup() {
          child.stdout.off("data", onData);
          child.off("exit", onExit);
        }
        function onData() {
          const found = findResponse(id);
          if (!found) {
            return;
          }
          cleanup();
          settled.resolve(found);
        }
        function onExit() {
          cleanup();
          settled.reject(
            new Error(
              `sidecar exited before response ${id}.\nstdout:\n${stdout.slice(-2000)}\nstderr:\n${stderr.slice(-2000)}`,
            ),
          );
        }
        child.stdout.on("data", onData);
        child.once("exit", onExit);
        return settled.promise;
      };

      try {
        child.stdin.write(
          `${JSON.stringify({
            id: "1",
            method: "bootstrapProject",
            params: {
              projectId: "proj-image-turn",
              projectPath: projectDir,
              forceNewSession: true,
              runtimeConfig: {
                providers: [
                  {
                    id: "provider-a",
                    runtimeProviderKey: "cw:provider-a",
                    type: "openai-compatible",
                    label: "Provider A",
                    baseUrl: "https://example.com/v1",
                    apiKey: "test-key",
                    models: [
                      {
                        id: "model-custom",
                        modelName: "custom-model",
                        modelLabel: "Custom",
                        contextSize: 200000,
                        defaultThinkingLevel: "medium",
                      },
                    ],
                  },
                ],
                activeModelRef: { providerId: "provider-a", modelId: "model-custom" },
                routing: { assignments: {} },
              },
            },
          })}\n`,
        );
        const bootstrap = await waitForResponse("1");
        expect(bootstrap.ok).toBe(true);

        child.stdin.write(
          `${JSON.stringify({
            id: "2",
            method: "recordImageTurn",
            params: {
              prompt: "draw a cat",
              providerId: "provider-a",
              images: [{ cachedPath: "/tmp/fake.png", mimeType: "image/png" }],
            },
          })}\n`,
        );
        const recorded = await waitForResponse("2");
        expect(recorded.ok).toBe(true);
        const result = recorded.result;
        if (!result || typeof result !== "object" || !("sessionFile" in result)) {
          throw new Error(
            `recordImageTurn response missing sessionFile: ${JSON.stringify(recorded)}`,
          );
        }
        const { sessionFile } = result;
        if (typeof sessionFile !== "string" || sessionFile.length === 0) {
          throw new Error(
            `recordImageTurn returned no session file: ${JSON.stringify(recorded)}`,
          );
        }
        expect(existsSync(sessionFile)).toBe(true);
        const sessionContent = readFileSync(sessionFile, "utf8");
        expect(sessionContent).toContain("codewave-image-turn");
        expect(sessionContent).toContain("draw a cat");
        expect(stderr).not.toContain("FATAL");
        expect(stderr).not.toContain("UNHANDLED REJECTION");

        child.stdin.write(
          `${JSON.stringify({ id: "3", method: "shutdownRuntime", params: {} })}\n`,
        );
        child.stdin.end();
        expect(await exited).toBe(0);
      } finally {
        child.kill("SIGKILL");
      }
    },
    120_000,
  );
});

/**
 * 会话交叉污染防护（打开项目B实际工作在项目A）的集成测试。
 * 前置事实（源自 @oh-my-pi/pi-coding-agent SessionManager 源码）：
 * - 会话文件按项目 cwd 的路径编码分桶（18.0.11 legacy 命名，见 session-paths.ts）：
 *   <home>/.omp/agent/sessions/<encoded-cwd>/；HOME 内为 `-<home 相对路径>`，
 *   tmpdir 内为 `-tmp-<tmp 相对路径>`，其余为 `--<绝对路径>--`，`/ \ :` 均编码为 `-`；
 *   17.2.5-17.2.8 的 hashed 名 `<scope>-<name>-<sha256>` 仅作迁移回退。
 * - header 是 type:"session" 且带 id/cwd 的 JSONL 行（前面可能有 title 占位行）。
 * - listSessions 只平扫会话目录下的 *.jsonl（不递归），按 mtime 新→旧排序。
 * - 会话文件是惰性落盘的：forceNewSession bootstrap 期间 createAgentSession 会追加
 *   session_init 并调用 ensureOnDisk，因此响应返回时文件已存在于项目分桶目录。
 */
describe("sidecar session cross-project isolation", () => {
  type SidecarProcess = {
    child: ChildProcessWithoutNullStreams;
    state: { stdout: string; stderr: string };
  };

  /**
   * 启动 sidecar 并写入输入行。不结束 stdin、不发送 shutdown：
   * SDK 的 dispose 会清理"没有 user/assistant 消息"的空会话文件，
   * 因此断言必须发生在进程存活期间，由调用方在断言后 kill。
   */
  function startSidecar(inputLines: string[], home: string): SidecarProcess {
    const child = spawn("bun", ["src/sidecar/index.js"], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, HOME: home },
    });
    const state = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => {
      state.stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      state.stderr += chunk.toString();
    });
    for (const line of inputLines) {
      child.stdin.write(line);
    }
    return { child, state };
  }

  /**
   * 等待 sidecar 累积输出满足 predicate。事件驱动：每收到一个 stdout chunk
   * 检查一次。真实计时器仅作超时兜底——被测对象是外部子进程，
   * 无法注入 fake timers。
   */
  async function waitForOutput(
    processHandle: SidecarProcess,
    predicate: (stdout: string) => boolean,
    timeoutMs = 60_000,
  ): Promise<void> {
    const { child, state } = processHandle;
    const { promise: done, resolve, reject } = Promise.withResolvers<void>();
    const timer = setTimeout(() => {
      reject(
        new Error(
          `timed out waiting for sidecar output.\nstdout:\n${state.stdout.slice(-2000)}\nstderr:\n${state.stderr.slice(-2000)}`,
        ),
      );
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", onData);
    };
    const onData = () => {
      if (predicate(state.stdout)) {
        cleanup();
        resolve();
      }
    };
    child.stdout.on("data", onData);
    onData();
    try {
      await done;
    } finally {
      cleanup();
    }
  }

  function ndjson(id: string, method: string, params: Record<string, unknown>) {
    return `${JSON.stringify({ id, method, params })}\n`;
  }

  function runtimeConfig() {
    return {
      providers: [
        {
          id: "provider-a",
          runtimeProviderKey: "cw:provider-a",
          type: "openai-compatible",
          label: "Provider A",
          baseUrl: "https://example.com/v1",
          apiKey: "test-key",
          models: [
            {
              id: "model-custom",
              modelName: "custom-model",
              modelLabel: "Custom",
              contextSize: 200000,
              defaultThinkingLevel: "medium",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-custom" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      contextCompression: { autoThreshold: 0.8 },
    };
  }

  /**
   * SDK 18.0.11 会话分桶目录（legacy 路径编码，见 session-paths.ts getDefaultSessionDirName）：
   * HOME 内 → `-<HOME 相对路径，/ \ : 一律转 ->`；tmpdir 内 → `-tmp-<tmpdir 相对路径>`；
   * 其余 → `--<绝对路径编码>--`。
   * 若 legacy 目录尚不存在、但 17.2.5-17.2.8 的 `<scope>-<readable>-<sha256>` 目录存在，
   * 则回退到 hashed 目录名（迁移尚未运行时仍能找到已落盘的会话）。
   */
  function projectSessionDir(home: string, projectPath: string): string {
    const canonicalize = (inputPath: string): string => {
      try {
        return realpathSync(resolve(inputPath));
      } catch {
        return resolve(inputPath);
      }
    };
    const canonical = canonicalize(projectPath);
    const homeRelative = relative(canonicalize(home), canonical);
    const tmpRelative = relative(canonicalize(tmpdir()), canonical);
    let scope: "home" | "tmp" | "abs";
    let dirName: string;
    if (homeRelative === "" || (!homeRelative.startsWith("..") && !isAbsolute(homeRelative))) {
      scope = "home";
      dirName = homeRelative ? `-${homeRelative.replace(/[/\\:]/g, "-")}` : "-";
    } else if (tmpRelative === "" || (!tmpRelative.startsWith("..") && !isAbsolute(tmpRelative))) {
      scope = "tmp";
      dirName = tmpRelative ? `-tmp-${tmpRelative.replace(/[/\\:]/g, "-")}` : "-tmp";
    } else {
      scope = "abs";
      dirName = `--${canonical.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
    }
    const sessionsRoot = join(home, ".omp", "agent", "sessions");
    const legacyDir = join(sessionsRoot, dirName);
    if (existsSync(legacyDir)) {
      return legacyDir;
    }
    const readable =
      basename(canonical)
        .replace(/[^a-zA-Z0-9._-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(-80) || "project";
    const digest = createHash("sha256").update(canonical.replaceAll("\\", "/")).digest("hex");
    const hashedDir = join(sessionsRoot, `${scope}-${readable}-${digest}`);
    return existsSync(hashedDir) ? hashedDir : legacyDir;
  }

  /** 按项目 cwd 分桶列出会话文件（mtime 新→旧），与 SDK 的平扫排序一致 */
  function projectSessions(home: string, projectPath: string): string[] {
    const dir = projectSessionDir(home, projectPath);
    if (!existsSync(dir)) {
      return [];
    }
    return readdirSync(dir)
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => join(dir, name))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  }

  /** 逐行解析 JSONL，返回第一条 type:"session" 的 header（title 占位行可出现在其前） */
  function readSessionHeader(file: string): { id: string; cwd: string } {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) {
        continue;
      }
      try {
        const record = JSON.parse(line) as { type?: string; id?: string; cwd?: string };
        if (record.type === "session" && typeof record.id === "string" && typeof record.cwd === "string") {
          return { id: record.id, cwd: record.cwd };
        }
      } catch {
        // title 占位行或截断行：忽略
      }
    }
    throw new Error(`no session header in ${file}`);
  }

  it("forceNewSession binds the new session to the project cwd", async () => {
    const home = await mkdtemp(join(tmpdir(), "cw-iso-home-"));
    const projectA = await mkdtemp(join(tmpdir(), "cw-iso-projA-"));
    const handle = startSidecar(
      [
        ndjson("1", "bootstrapProject", {
          projectId: "projA",
          projectPath: projectA,
          forceNewSession: true,
          runtimeConfig: runtimeConfig(),
        }),
        ndjson("2", "sendPrompt", { agentId: "default", input: "hi", thinkingLevel: "low" }),
      ],
      home,
    );
    try {
      await waitForOutput(
        handle,
        (stdout) => stdout.includes('"id":"2"') && projectSessions(home, projectA).length > 0,
      );
      expect(handle.state.stderr).not.toContain("FATAL");
      expect(handle.state.stderr).not.toContain("UNHANDLED REJECTION");
      expect(handle.state.stdout).toContain('"ok":true');
      expect(handle.state.stdout).toContain('"runtimeState":"ready"');
      const files = projectSessions(home, projectA);
      const header = readSessionHeader(files[0]);
      expect(resolve(header.cwd)).toBe(resolve(projectA));
    } finally {
      handle.child.kill("SIGKILL");
    }
  });

  it("rejects restoring a session file that belongs to another project", async () => {
    const home = await mkdtemp(join(tmpdir(), "cw-xp-home-"));
    const projectA = await mkdtemp(join(tmpdir(), "cw-xp-projA-"));
    const projectB = await mkdtemp(join(tmpdir(), "cw-xp-projB-"));
    // 进程1：在项目A绑定新建会话并落盘
    const first = startSidecar(
      [
        ndjson("1", "bootstrapProject", {
          projectId: "projA",
          projectPath: projectA,
          forceNewSession: true,
          runtimeConfig: runtimeConfig(),
        }),
        ndjson("2", "sendPrompt", { agentId: "default", input: "hi", thinkingLevel: "low" }),
      ],
      home,
    );
    let sessionFile: string;
    try {
      await waitForOutput(
        first,
        (stdout) => stdout.includes('"id":"2"') && projectSessions(home, projectA).length > 0,
      );
      expect(first.state.stdout).toContain('"ok":true');
      const files = projectSessions(home, projectA);
      sessionFile = files[0];
    } finally {
      first.child.kill("SIGKILL");
    }
    // 进程2：项目B恢复项目A的会话文件 → 必须在 bootstrap 阶段拒绝恢复
    const second = startSidecar(
      [
        ndjson("1", "bootstrapProject", {
          projectId: "projB",
          projectPath: projectB,
          restoreSessionFile: sessionFile,
          runtimeConfig: runtimeConfig(),
        }),
      ],
      home,
    );
    try {
      await waitForOutput(second, (stdout) => stdout.includes('"id":"1"'));
      expect(second.state.stderr).not.toContain("FATAL");
      expect(second.state.stderr).not.toContain("UNHANDLED REJECTION");
      expect(second.state.stdout).toContain('"ok":false');
      expect(second.state.stdout).toContain('"reason":"restore-failed"');
      expect(second.state.stdout).toContain("cwd mismatch");
    } finally {
      second.child.kill("SIGKILL");
    }
  });

  it("restores a same-project session without rejection", async () => {
    const home = await mkdtemp(join(tmpdir(), "cw-rt-home-"));
    const projectA = await mkdtemp(join(tmpdir(), "cw-rt-projA-"));
    // 进程1：项目A建会话并落盘
    const first = startSidecar(
      [
        ndjson("1", "bootstrapProject", {
          projectId: "projA",
          projectPath: projectA,
          forceNewSession: true,
          runtimeConfig: runtimeConfig(),
        }),
        ndjson("2", "sendPrompt", { agentId: "default", input: "hi", thinkingLevel: "low" }),
      ],
      home,
    );
    let sessionFile: string;
    try {
      await waitForOutput(
        first,
        (stdout) => stdout.includes('"id":"2"') && projectSessions(home, projectA).length > 0,
      );
      expect(first.state.stdout).toContain('"ok":true');
      const files = projectSessions(home, projectA);
      sessionFile = files[0];
    } finally {
      first.child.kill("SIGKILL");
    }
    // 进程2：项目A恢复自己的会话 → 正常 ready
    const second = startSidecar(
      [
        ndjson("1", "bootstrapProject", {
          projectId: "projA",
          projectPath: projectA,
          restoreSessionFile: sessionFile,
          runtimeConfig: runtimeConfig(),
        }),
      ],
      home,
    );
    try {
      await waitForOutput(second, (stdout) => stdout.includes('"id":"1"'));
      expect(second.state.stderr).not.toContain("FATAL");
      expect(second.state.stderr).not.toContain("UNHANDLED REJECTION");
      expect(second.state.stdout).toContain('"ok":true');
      expect(second.state.stdout).toContain('"runtimeState":"ready"');
    } finally {
      second.child.kill("SIGKILL");
    }
  });
});
