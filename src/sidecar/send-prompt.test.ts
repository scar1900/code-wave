import { describe, expect, it, vi, beforeEach } from "vitest";

const maybeInjectBuildModeOrchestrateSteer = vi.fn();

vi.mock("./delegation-defaults.js", () => ({
  maybeInjectBuildModeOrchestrateSteer,
}));

const mockPlanSteer = "<code-wave-plan-steer>test plan steer text</code-wave-plan-steer>";
const mockOrchestrateSteer = "<code-wave-orchestrate-output-policy>test orchestrate steer</code-wave-orchestrate-output-policy>";

vi.mock("./prompt-overrides.js", () => ({
  getPromptOverrides: () => ({
    default: { appendSystemPrompt: "default-override" },
    plan: { steer: mockPlanSteer },
    orchestrate: { steer: mockOrchestrateSteer },
  }),
}));

const detectInputLanguage = vi.fn();
const getLanguageSteer = vi.fn();

vi.mock("./language-detection.js", () => ({
  detectInputLanguage,
  getLanguageSteer,
}));

const { sendSessionPrompt } = await import("./send-prompt.js");

describe("sendSessionPrompt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: orchestrate steer not injected. Individual tests override.
    maybeInjectBuildModeOrchestrateSteer.mockResolvedValue(false);
    // Default: input is English (no language steer). Individual tests override.
    detectInputLanguage.mockReturnValue(null);
    getLanguageSteer.mockReturnValue(undefined);
  });
  it("uses a normal prompt when the session is idle", async () => {
    const prompt = vi.fn().mockResolvedValue(true);

    await sendSessionPrompt({
      session: {
        isStreaming: false,
        prompt,
        sendCustomMessage: vi.fn(),
      },
      primaryMode: "build",
      input: "Inspect the renderer state flow.",
      mainAgentOrchestrator: true,
    });

    expect(maybeInjectBuildModeOrchestrateSteer).toHaveBeenCalledWith(
      expect.objectContaining({
        deliverAs: undefined,
      }),
    );
    expect(prompt).toHaveBeenCalledWith("Inspect the renderer state flow.");
  });

  it("queues hidden orchestrate notice and prompt as follow-up while streaming", async () => {
    const prompt = vi.fn().mockResolvedValue(true);

    await sendSessionPrompt({
      session: {
        isStreaming: true,
        prompt,
        sendCustomMessage: vi.fn(),
      },
      primaryMode: "build",
      input: "Keep refining the brainstorm output.",
      mainAgentOrchestrator: true,
    });

    expect(maybeInjectBuildModeOrchestrateSteer).toHaveBeenCalledWith(
      expect.objectContaining({
        deliverAs: "followUp",
      }),
    );
    expect(prompt).toHaveBeenCalledWith(
      "Keep refining the brainstorm output.",
      { streamingBehavior: "followUp" },
    );
  });

  it("passes images inside prompt options when session is idle", async () => {
    const prompt = vi.fn().mockResolvedValue(true);
    const images = [{ type: "image" as const, data: "BASE64", mimeType: "image/png" }];

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage: vi.fn() },
      primaryMode: "build",
      input: "look at this",
      images,
    });

    expect(prompt).toHaveBeenCalledWith("look at this", { images });
  });

  it("passes images and followUp options together when streaming", async () => {
    const prompt = vi.fn().mockResolvedValue(true);
    const images = [{ type: "image" as const, data: "BASE64", mimeType: "image/png" }];

    await sendSessionPrompt({
      session: { isStreaming: true, prompt, sendCustomMessage: vi.fn() },
      primaryMode: "build",
      input: "more",
      images,
    });

    expect(prompt).toHaveBeenCalledWith("more", {
      images,
      streamingBehavior: "followUp",
    });
  });

  it("omits images argument when images is undefined", async () => {
    const prompt = vi.fn().mockResolvedValue(true);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage: vi.fn() },
      primaryMode: "build",
      input: "plain",
    });

    expect(prompt).toHaveBeenCalledWith("plain");
    expect(prompt).not.toHaveBeenCalledWith(
      "plain",
      undefined,
      expect.anything(),
    );
  });

  it("omits images argument when images is an empty array", async () => {
    const prompt = vi.fn().mockResolvedValue(true);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage: vi.fn() },
      primaryMode: "build",
      input: "plain",
      images: [],
    });

    expect(prompt).toHaveBeenCalledWith("plain");
    expect(prompt).not.toHaveBeenCalledWith(
      "plain",
      [],
      expect.anything(),
    );
  });

  it("injects hidden plan steer before prompt when primaryMode is plan and session is idle", async () => {
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "plan",
      input: "Design the auth flow.",
    });

    // steer injected with display:false before prompt
    expect(sendCustomMessage).toHaveBeenCalledTimes(1);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      {
        customType: "codewave-plan-steer",
        content: mockPlanSteer,
        display: false,
        attribution: "user",
      },
      undefined,
    );
    // prompt still called with original input
    expect(prompt).toHaveBeenCalledWith("Design the auth flow.");
  });

  it("injects plan steer as followUp when streaming", async () => {
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: true, prompt, sendCustomMessage },
      primaryMode: "plan",
      input: "Refine the approach.",
    });

    expect(sendCustomMessage).toHaveBeenCalledWith(
      {
        customType: "codewave-plan-steer",
        content: mockPlanSteer,
        display: false,
        attribution: "user",
      },
      { deliverAs: "followUp" },
    );
    expect(prompt).toHaveBeenCalledWith("Refine the approach.", {
      streamingBehavior: "followUp",
    });
  });

  it("does not inject plan steer when primaryMode is build", async () => {
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Fix the bug.",
    });

    expect(sendCustomMessage).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenCalledWith("Fix the bug.");
  });

  it("injects steer before prompt call (order check)", async () => {
    const callOrder: string[] = [];
    const prompt = vi.fn().mockImplementation(() => {
      callOrder.push("prompt");
      return Promise.resolve(true);
    });
    const sendCustomMessage = vi.fn().mockImplementation(() => {
      callOrder.push("sendCustomMessage");
      return Promise.resolve(false);
    });

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "plan",
      input: "Plan the migration.",
    });

    expect(callOrder).toEqual(["sendCustomMessage", "prompt"]);
  });

  it("injects orchestrate override steer after orchestrate steer when orchestrate is active", async () => {
    maybeInjectBuildModeOrchestrateSteer.mockResolvedValue(true);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Orchestrate the refactor.",
      mainAgentOrchestrator: true,
    });

    // orchestrate override steer injected with display:false
    expect(sendCustomMessage).toHaveBeenCalledTimes(1);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      {
        customType: "codewave-orchestrate-steer",
        content: mockOrchestrateSteer,
        display: false,
        attribution: "user",
      },
      undefined,
    );
    expect(prompt).toHaveBeenCalledWith("Orchestrate the refactor.");
  });

  it("injects orchestrate override as followUp when streaming", async () => {
    maybeInjectBuildModeOrchestrateSteer.mockResolvedValue(true);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: true, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Continue orchestration.",
      mainAgentOrchestrator: true,
    });

    expect(sendCustomMessage).toHaveBeenCalledWith(
      {
        customType: "codewave-orchestrate-steer",
        content: mockOrchestrateSteer,
        display: false,
        attribution: "user",
      },
      { deliverAs: "followUp" },
    );
  });

  it("does not inject orchestrate override when orchestrate steer was not injected", async () => {
    maybeInjectBuildModeOrchestrateSteer.mockResolvedValue(false);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Fix the bug.",
    });

    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("injects orchestrate override before plan steer when both are active (build+orchestrate does not trigger plan)", async () => {
    // orchestrate only fires in build mode, plan steer only in plan mode,
    // so they never co-inject. This test confirms plan steer is NOT injected
    // when orchestrate is active in build mode.
    maybeInjectBuildModeOrchestrateSteer.mockResolvedValue(true);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Orchestrate everything.",
      mainAgentOrchestrator: true,
    });

    // only orchestrate steer, not plan steer
    expect(sendCustomMessage).toHaveBeenCalledTimes(1);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        customType: "codewave-orchestrate-steer",
      }),
      undefined,
    );
  });

  // --- Language steer tests ---

  const mockZhSteer = "<language-directive>中文测试</language-directive>";

  it("injects language steer when input is Chinese (idle session)", async () => {
    detectInputLanguage.mockReturnValue("zh");
    getLanguageSteer.mockReturnValue(mockZhSteer);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "帮我修复这个bug",
    });

    expect(sendCustomMessage).toHaveBeenCalledTimes(1);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      {
        customType: "codewave-language-steer",
        content: mockZhSteer,
        display: false,
        attribution: "user",
      },
      undefined,
    );
    expect(prompt).toHaveBeenCalledWith("帮我修复这个bug");
  });

  it("injects language steer as followUp when streaming", async () => {
    detectInputLanguage.mockReturnValue("zh");
    getLanguageSteer.mockReturnValue(mockZhSteer);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: true, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "继续优化",
    });

    expect(sendCustomMessage).toHaveBeenCalledWith(
      {
        customType: "codewave-language-steer",
        content: mockZhSteer,
        display: false,
        attribution: "user",
      },
      { deliverAs: "followUp" },
    );
  });

  it("does not inject language steer for English input", async () => {
    detectInputLanguage.mockReturnValue(null);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Fix this bug",
    });

    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("does not inject language steer when detection returns null", async () => {
    detectInputLanguage.mockReturnValue(null);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Some input",
    });

    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("does not inject language steer when steer text is undefined", async () => {
    detectInputLanguage.mockReturnValue("zh");
    getLanguageSteer.mockReturnValue(undefined);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "帮我修复这个bug",
    });

    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("injects language steer after orchestrate steer, before prompt (order check)", async () => {
    maybeInjectBuildModeOrchestrateSteer.mockResolvedValue(true);
    detectInputLanguage.mockReturnValue("zh");
    getLanguageSteer.mockReturnValue(mockZhSteer);
    const callOrder: string[] = [];
    const prompt = vi.fn().mockImplementation(() => {
      callOrder.push("prompt");
      return Promise.resolve(true);
    });
    const sendCustomMessage = vi.fn().mockImplementation((msg: { customType: string }) => {
      callOrder.push(msg.customType);
      return Promise.resolve(false);
    });

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "编排这个重构",
      mainAgentOrchestrator: true,
    });

    // Language steer injected after orchestrate, both before prompt
    expect(callOrder).toEqual([
      "codewave-orchestrate-steer",
      "codewave-language-steer",
      "prompt",
    ]);
  });

  it("injects project memory before the language steer on the first turn", async () => {
    detectInputLanguage.mockReturnValue("zh");
    getLanguageSteer.mockReturnValue(mockZhSteer);
    const callOrder: string[] = [];
    const prompt = vi.fn().mockImplementation(() => {
      callOrder.push("prompt");
      return Promise.resolve(true);
    });
    const sendCustomMessage = vi.fn().mockImplementation((msg: { customType: string }) => {
      callOrder.push(msg.customType);
      return Promise.resolve(false);
    });

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "继续改聊天频道",
      projectMemorySteer: "<project-decision-memory>Guild chat closes.</project-decision-memory>",
    });

    expect(callOrder).toEqual([
      "codewave-project-memory-steer",
      "codewave-language-steer",
      "prompt",
    ]);
    expect(sendCustomMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        customType: "codewave-project-memory-steer",
        display: false,
        content: "<project-decision-memory>Guild chat closes.</project-decision-memory>",
      }),
      undefined,
    );
  });

  it("does not inject a project memory steer when none is provided", async () => {
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "build",
      input: "Inspect the renderer state flow.",
      projectMemorySteer: "   ",
    });

    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("injects both plan steer and language steer when plan mode with Chinese input", async () => {
    detectInputLanguage.mockReturnValue("zh");
    getLanguageSteer.mockReturnValue(mockZhSteer);
    const prompt = vi.fn().mockResolvedValue(true);
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    await sendSessionPrompt({
      session: { isStreaming: false, prompt, sendCustomMessage },
      primaryMode: "plan",
      input: "设计一个认证流程",
    });

    expect(sendCustomMessage).toHaveBeenCalledTimes(2);
    expect(sendCustomMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ customType: "codewave-plan-steer" }),
      undefined,
    );
    expect(sendCustomMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ customType: "codewave-language-steer" }),
      undefined,
    );
  });

});
