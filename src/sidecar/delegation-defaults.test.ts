import { describe, expect, it, vi } from "vitest";

vi.mock("@oh-my-pi/pi-coding-agent", () => {
  type OverrideMap = Record<string, unknown>;

  class MockSettings {
    values: Map<string, unknown>;
    roles: Record<string, string>;
    agentModelOverrides: Record<string, string>;

    static isolated(initialOverrides: OverrideMap = {}) {
      return new MockSettings(initialOverrides);
    }

    constructor(initialOverrides: OverrideMap = {}) {
      this.values = new Map(Object.entries(initialOverrides));
      this.roles = {};
      this.agentModelOverrides = {};
    }

    override(path: string, value: unknown) {
      if (path === "task.agentModelOverrides") {
        this.agentModelOverrides = value as Record<string, string>;
      }
      this.values.set(path, value);
    }

    overrideModelRoles(roles: Record<string, string>) {
      this.roles = roles;
    }

    get(path: string) {
      return this.values.get(path);
    }
  }

  return {
    Settings: MockSettings,
  };
});

vi.mock("@oh-my-pi/pi-coding-agent/modes/orchestrate", () => ({
  renderOrchestrateNotice: (_options: { tools: readonly string[] }) =>
    "hidden orchestrate notice",
  containsOrchestrate: (text: string) => /(^|\s)orchestrate(\s|$)/.test(text),
}));

const {
  createOrchestrateSteeringMessage,
  createSidecarSettings,
  maybeInjectBuildModeOrchestrateSteer,
} = await import("./delegation-defaults.js");

describe("sidecar delegation defaults", () => {
  it("initializes session settings with preferred task delegation", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: {},
      autoThreshold: 0.7,
    });

    expect(settings.get("task.eager")).toBe("preferred");
    expect(settings.get("task.maxConcurrency")).toBe(3);
  });

  it("sets task.maxConcurrency from maxParallelSubagents", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      maxParallelSubagents: 5,
      autoThreshold: 0.7,
    });

    expect(settings.get("task.maxConcurrency")).toBe(5);
  });

  it("clamps task.maxConcurrency to the allowed range", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      maxParallelSubagents: 99,
      autoThreshold: 0.7,
    });

    expect(settings.get("task.maxConcurrency")).toBe(16);
  });

  it("applies agentModelOverrides when provided", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: { reviewer: "cw:provider/review-model" },
      autoThreshold: 0.7,
    });

    expect(settings.get("task.agentModelOverrides")).toEqual({
      reviewer: "cw:provider/review-model",
    });
  });

  it("declares an explicit compaction method order without the legacy strategy key", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      autoThreshold: 0.7,
    });

    expect(settings.get("compaction.methodOrder")).toEqual(["remote", "soft"]);
    expect(settings.get("compaction.strategy")).toBeUndefined();
  });

  it("enables edit auto-repair and smart unexpected-stop detection", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      autoThreshold: 0.7,
    });

    expect(settings.get("edit.autoRepair.enabled")).toBe(true);
    expect(settings.get("features.unexpectedStopDetection")).toBe("smart");
  });

  it("defaults project memory to the sharpshooter backend", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      autoThreshold: 0.7,
    });

    expect(settings.get("memory.backend")).toBe("sharpshooter");
  });

  it("disables the memory backend when projectMemory.enabled is false", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      autoThreshold: 0.7,
      projectMemory: { enabled: false },
    });

    expect(settings.get("memory.backend")).toBe("off");
  });

  it("sets task.eager to default when mainAgentOrchestrator is false", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      mainAgentOrchestrator: false,
      maxParallelSubagents: 3,
      autoThreshold: 0.7,
    });

    expect(settings.get("task.eager")).toBe("default");
  });

  it("disables the SDK native browser tool so browser-use MCP is not filtered", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: {},
      autoThreshold: 0.7,
    });

    expect(settings.get("browser.enabled")).toBe(false);
  });

  it("disables the SDK keyword-triggered orchestrate notice", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: {},
      autoThreshold: 0.7,
    });

    expect(settings.get("magicKeywords.orchestrate")).toBe(false);
  });

  it("configures SDK compaction with explicit method order and mapped threshold", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: {},
      autoThreshold: 0.7,
    });
    expect(settings.get("compaction.enabled")).toBe(true);
    expect(settings.get("compaction.methodOrder")).toEqual(["remote", "soft"]);
    expect(settings.get("compaction.thresholdPercent")).toBe(70);
    expect(settings.get("compaction.supersedeReads")).toBe(true);
  });

  it("maps autoThreshold 0.6 to thresholdPercent 60", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: {},
      autoThreshold: 0.6,
    });
    expect(settings.get("compaction.thresholdPercent")).toBe(60);
  });

  it("injects append-only context mode when appendOnlyContext is true", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: {},
      autoThreshold: 0.7,
      appendOnlyContext: true,
    });
    expect(settings.get("provider.appendOnlyContext")).toBe("on");
  });

  it("leaves append-only context mode at SDK default when appendOnlyContext is false", () => {
    const settings = createSidecarSettings({
      approvalPolicy: "approval",
      roles: {},
      agentModelOverrides: {},
      autoThreshold: 0.7,
      appendOnlyContext: false,
    });
    expect(settings.get("provider.appendOnlyContext")).not.toBe("on");
  });

  it("injects one hidden orchestrate steer for ordinary build-mode prompts", async () => {
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    const injected = await maybeInjectBuildModeOrchestrateSteer({
      session: { sendCustomMessage },
      primaryMode: "build",
      input: "Please explore the repo and trace the issue.",
    });

    expect(injected).toBe(true);
    expect(sendCustomMessage).toHaveBeenCalledTimes(1);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      createOrchestrateSteeringMessage([]),
    );
  });

  it("injects the orchestrate steer using the session's enabled tool names", async () => {
    const sendCustomMessage = vi.fn().mockResolvedValue(false);
    const steer = createOrchestrateSteeringMessage(["task"]);

    expect(steer.content).toBe("hidden orchestrate notice");

    const injected = await maybeInjectBuildModeOrchestrateSteer({
      session: {
        sendCustomMessage,
        getEnabledToolNames: () => ["task", "read"],
      },
      primaryMode: "build",
      input: "Please explore the repo and trace the issue.",
    });

    expect(injected).toBe(true);
    expect(sendCustomMessage).toHaveBeenCalledWith({
      customType: "orchestrate-notice",
      content: steer.content,
      display: false,
      attribution: "user",
    });
  });

  it("does not inject a duplicate steer when the prompt already contains standalone orchestrate", async () => {
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    const injected = await maybeInjectBuildModeOrchestrateSteer({
      session: { sendCustomMessage },
      primaryMode: "build",
      input: "Please orchestrate the exploration across subagents.",
    });

    expect(injected).toBe(false);
    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("does not inject hidden orchestrate steering while plan mode is active", async () => {
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    const injected = await maybeInjectBuildModeOrchestrateSteer({
      session: { sendCustomMessage },
      primaryMode: "plan",
      input: "Please inspect the current implementation.",
    });

    expect(injected).toBe(false);
    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("does not inject hidden orchestration while a turn is already streaming", async () => {
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    const injected = await maybeInjectBuildModeOrchestrateSteer({
      session: { sendCustomMessage, isStreaming: true },
      primaryMode: "build",
      input: "Please explore the runtime setup.",
    });

    expect(injected).toBe(false);
    expect(sendCustomMessage).not.toHaveBeenCalled();
  });

  it("queues hidden orchestration as a follow-up while the session is already streaming", async () => {
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    const injected = await maybeInjectBuildModeOrchestrateSteer({
      session: { sendCustomMessage, isStreaming: true },
      primaryMode: "build",
      input: "Please explore the runtime setup.",
      deliverAs: "followUp",
    });

    expect(injected).toBe(true);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      createOrchestrateSteeringMessage([]),
      { deliverAs: "followUp" },
    );
  });

  it("does not inject orchestrate steer when mainAgentOrchestrator is false", async () => {
    const sendCustomMessage = vi.fn().mockResolvedValue(false);

    const injected = await maybeInjectBuildModeOrchestrateSteer({
      session: { sendCustomMessage },
      primaryMode: "build",
      input: "Please explore the repo and trace the issue.",
      mainAgentOrchestrator: false,
    });

    expect(injected).toBe(false);
    expect(sendCustomMessage).not.toHaveBeenCalled();
  });
});
