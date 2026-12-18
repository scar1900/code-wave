import { beforeEach, describe, expect, it } from "vitest";
import {
  getBrowserAgentRuntime,
  mergeBrowserAgentEnv,
  setBrowserAgentRuntime,
} from "./browser-agent-env.js";

type McpServerFixture = { name: string; env?: Record<string, string> };

describe("mergeBrowserAgentEnv", () => {
  beforeEach(() => {
    setBrowserAgentRuntime(null);
  });

  it("returns servers unchanged when no runtime is set", () => {
    const servers: McpServerFixture[] = [
      { name: "browser-use", env: { BROWSER_USE_CONFIG_DIR: "/cfg" } },
      { name: "figma", env: { FIGMA_KEY: "f" } },
    ];
    expect(mergeBrowserAgentEnv(servers)).toBe(servers);
  });

  it("returns servers unchanged after the runtime is reset to null", () => {
    setBrowserAgentRuntime({
      apiKey: "sk-test",
      baseUrl: "https://api.example/v1",
      model: "deepseek-chat",
    });
    setBrowserAgentRuntime(null);
    const servers = [{ name: "browser-use", env: {} }];
    expect(mergeBrowserAgentEnv(servers)).toBe(servers);
    expect(getBrowserAgentRuntime()).toBeNull();
  });

  it("merges the full runtime triple into the browser-use server env", () => {
    setBrowserAgentRuntime({
      apiKey: "sk-test",
      baseUrl: "https://api.example/v1",
      model: "deepseek-chat",
    });
    const figma = { name: "figma", env: { FIGMA_KEY: "f" } };
    const servers: McpServerFixture[] = [
      { name: "browser-use", env: { BROWSER_USE_CONFIG_DIR: "/cfg" } },
      figma,
    ];
    const merged = mergeBrowserAgentEnv(servers);
    expect(merged).not.toBe(servers);
    expect(merged[0]).toEqual({
      name: "browser-use",
      env: {
        BROWSER_USE_CONFIG_DIR: "/cfg",
        OPENAI_API_KEY: "sk-test",
        OPENAI_BASE_URL: "https://api.example/v1",
        BROWSER_USE_LLM_MODEL: "deepseek-chat",
      },
    });
    expect(merged[1]).toBe(figma);
  });

  it("creates env when the browser-use server has none and omits missing runtime fields", () => {
    setBrowserAgentRuntime({ apiKey: "sk-test" });
    const merged = mergeBrowserAgentEnv([{ name: "browser-use" }]);
    expect(merged[0]).toEqual({
      name: "browser-use",
      env: { OPENAI_API_KEY: "sk-test" },
    });
    expect(merged[0]).not.toHaveProperty("env.OPENAI_BASE_URL");
    expect(merged[0]).not.toHaveProperty("env.BROWSER_USE_LLM_MODEL");
  });

  it("preserves an existing BROWSER_USE_CONFIG_DIR", () => {
    setBrowserAgentRuntime({
      apiKey: "sk-test",
      baseUrl: "https://api.example/v1",
      model: "deepseek-chat",
    });
    const merged = mergeBrowserAgentEnv([
      { name: "browser-use", env: { BROWSER_USE_CONFIG_DIR: "/managed-config" } },
    ]);
    expect(merged[0]?.env?.BROWSER_USE_CONFIG_DIR).toBe("/managed-config");
  });

  it("leaves non-browser-use servers untouched even with a full runtime", () => {
    setBrowserAgentRuntime({
      apiKey: "sk-test",
      baseUrl: "https://api.example/v1",
      model: "deepseek-chat",
    });
    const figma = { name: "figma", env: { FIGMA_KEY: "f" } };
    const codex = { name: "openai-codex" };
    const merged = mergeBrowserAgentEnv([figma, codex]);
    expect(merged[0]).toBe(figma);
    expect(merged[1]).toBe(codex);
  });

  it("exposes the stored runtime via getBrowserAgentRuntime", () => {
    const runtime = {
      apiKey: "sk-test",
      baseUrl: "https://api.example/v1",
      model: "deepseek-chat",
    };
    setBrowserAgentRuntime(runtime);
    expect(getBrowserAgentRuntime()).toBe(runtime);
  });
});
