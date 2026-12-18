// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "./chat-store";
import { applyActiveModelThinkingLevel } from "./refresh-composer-catalog";
import { createInitialComposerDraft } from "./composer-state";
import { createInitialEnvironmentPanelState } from "@renderer/features/environment/environment-panel-state";

describe("applyActiveModelThinkingLevel", () => {
  beforeEach(() => {
    // Seed a known baseline, mirroring the store initialization pattern used by
    // Composer.test.tsx / ChatPage.test.tsx.
    useChatStore.setState({
      selectedThinkingLevel: "medium",
      activeSessionHandle: "test-handle",
      sessionsById: {
        "test-handle": {
          handle: "test-handle",
          generation: 0,
          projectId: "project-a",
          projectPath: "/tmp/project-a",
          currentAgentId: "default",
          currentSessionId: "session-a",
          runtimeState: "ready",
          appPhase: "ready",
          lastError: null,
          pendingApproval: null,
          restoreTargetSessionFile: null,
          timeline: [],
          messages: [],
          selectedThinkingLevel: "medium",
          imageGenerationEnabled: false,
          imageAutoReferenceEnabled: true,
          activeSubagentId: null,
          environmentPanel: createInitialEnvironmentPanelState(),
          composerDraft: createInitialComposerDraft(),
          queuedMessages: [],
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
          planAwaitingApproval: false,
          retryAttempt: null,
          retryMaxAttempts: null,
          isCompressing: false,
          contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
          restoringSessionFile: null,
          restoreSessionError: null,
          pendingRestoredSessionOpen: false,
          isWaitingForWriteLock: false,
          modelOverrides: { build: null, plan: null },
        },
      },
    });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      writable: true,
      value: {
        getModelDirectory: vi.fn(),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("applies the active model's defaultThinkingLevel, overwriting a stale residual value", async () => {
    vi.mocked(window.codeWave.getModelDirectory).mockResolvedValue({
      ok: true,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible",
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          hasOAuth: false,
          models: [
            {
              id: "model-a",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "high",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      isConfigured: true,
    });

    // Residual value from a previous session — the bug being fixed.
    useChatStore.setState({ selectedThinkingLevel: "medium" });

    await applyActiveModelThinkingLevel();

    expect(useChatStore.getState().selectedThinkingLevel).toBe("high");
  });

  it("leaves selectedThinkingLevel untouched when the directory has no active model", async () => {
    vi.mocked(window.codeWave.getModelDirectory).mockResolvedValue({
      ok: true,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      isConfigured: false,
    });

    useChatStore.setState({ selectedThinkingLevel: "low" });

    await applyActiveModelThinkingLevel();

    expect(useChatStore.getState().selectedThinkingLevel).toBe("low");
  });

  it("prefers the session build override over the directory default when applying the thinking level", async () => {
    vi.mocked(window.codeWave.getModelDirectory).mockResolvedValue({
      ok: true,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible",
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          hasOAuth: false,
          models: [
            {
              id: "model-a",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "high",
            },
            {
              id: "model-b",
              modelName: "deepseek-lite",
              modelLabel: "Lite",
              contextSize: 32000,
              defaultThinkingLevel: "minimal",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      isConfigured: true,
    });

    // The session pins a different build model than the directory default, so
    // the override's default thinking level must win.
    useChatStore.setState({
      sessionsById: {
        "test-handle": {
          ...useChatStore.getState().sessionsById["test-handle"]!,
          modelOverrides: {
            build: { providerId: "provider-a", modelId: "model-b" },
            plan: null,
          },
        },
      },
    });
    useChatStore.setState({ selectedThinkingLevel: "medium" });

    await applyActiveModelThinkingLevel();

    expect(useChatStore.getState().selectedThinkingLevel).toBe("minimal");
  });

  it("leaves selectedThinkingLevel untouched until the active session is registered, then applies the model default", async () => {
    vi.mocked(window.codeWave.getModelDirectory).mockResolvedValue({
      ok: true,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible",
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          hasOAuth: false,
          models: [
            {
              id: "model-a",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "high",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      isConfigured: true,
    });

    // Simulate startup order: applyActiveModelThinkingLevel() runs before the
    // active session handle has been registered in the store, so it must
    // early-return instead of applying the model default.
    const seededSession = useChatStore.getState().sessionsById["test-handle"]!;
    useChatStore.setState({
      activeSessionHandle: null,
      sessionsById: {},
      selectedThinkingLevel: "medium",
    });

    await applyActiveModelThinkingLevel();

    // No handle/session yet — the level must be left untouched.
    expect(useChatStore.getState().selectedThinkingLevel).toBe("medium");

    // The orchestrator re-invokes after the handle registers (ChatPage fix);
    // now the model's default thinking level is applied.
    useChatStore.setState({
      activeSessionHandle: "test-handle",
      sessionsById: { "test-handle": seededSession },
    });

    await applyActiveModelThinkingLevel();

    expect(useChatStore.getState().selectedThinkingLevel).toBe("high");
  });

  it("leaves selectedThinkingLevel untouched when the active model cannot be resolved", async () => {
    // activeModelRef points at a provider that does not exist in the directory.
    vi.mocked(window.codeWave.getModelDirectory).mockResolvedValue({
      ok: true,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible",
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          hasOAuth: false,
          models: [
            {
              id: "model-a",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "high",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-missing", modelId: "model-a" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      isConfigured: true,
    });

    useChatStore.setState({ selectedThinkingLevel: "low" });

    await applyActiveModelThinkingLevel();

    expect(useChatStore.getState().selectedThinkingLevel).toBe("low");
  });
});
