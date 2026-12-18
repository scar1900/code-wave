import { describe, expect, it, vi } from "vitest";
import { createSessionControlsController } from "./session-controls";

function makeGoalRuntime(overrides: Partial<{
  createGoal: ReturnType<typeof vi.fn>;
  replaceGoal: ReturnType<typeof vi.fn>;
  pauseGoal: ReturnType<typeof vi.fn>;
  dropGoal: ReturnType<typeof vi.fn>;
}> = {}) {
  return {
    createGoal: overrides.createGoal ?? vi.fn(async ({ objective }: { objective: string }) => ({
      enabled: true,
      goal: { objective, tokenBudget: undefined },
    })),
    replaceGoal: overrides.replaceGoal ?? vi.fn(async ({ objective }: { objective: string }) => ({
      enabled: true,
      goal: { objective, tokenBudget: undefined },
    })),
    pauseGoal: overrides.pauseGoal ?? vi.fn(async () => undefined),
    dropGoal: overrides.dropGoal ?? vi.fn(async () => undefined),
  };
}

function makeModelRegistry() {
  return {
    find: vi.fn(),
  } as unknown as import("@oh-my-pi/pi-coding-agent").ModelRegistry;
}

function makeRuntimeConfig(overrides: {
  activeModelRef?: { providerId: string; modelId: string };
  planModelRef?: { providerId: string; modelId: string };
} = {}) {
  const refs = [
    overrides.activeModelRef ?? { providerId: "p1", modelId: "m1" },
    ...(overrides.planModelRef ? [overrides.planModelRef] : []),
  ];
  const providers = refs.map((ref) => ({
    id: ref.providerId,
    runtimeProviderKey: `cw:${ref.providerId}`,
    models: [{ id: ref.modelId, modelName: ref.modelId }],
  }));

  return {
    providers,
    activeModelRef: overrides.activeModelRef ?? { providerId: "p1", modelId: "m1" },
    routing: {
      assignments: overrides.planModelRef
        ? { plan: overrides.planModelRef }
        : {},
    },
  } as unknown as import("@shared/types/provider").ResolvedGlobalRuntimeConfig;
}

describe("session-controls controller", () => {
  it("disables goal and loop when plan mode is enabled", async () => {
    const session = {
      getPlanModeState: () => undefined,
      setPlanModeState: () => {},
      setPlanProposalHandler: vi.fn(),
      setGoalModeState: () => {},
      setModel: vi.fn(async () => ({ switched: true })),
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: true, objective: "Finish task", tokenBudget: undefined },
        loop: { enabled: true, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
    });

    const next = await controller.setPrimaryMode({ primaryMode: "plan" });

    expect(next.primaryMode).toBe("plan");
    expect(next.goal.enabled).toBe(false);
    expect(next.loop.enabled).toBe(false);
    expect(next.activePlanFilePath).toBe("local://PLAN.md");
  });

  it("switches to the plan route model when entering plan mode", async () => {
    const planModel = { provider: "cw:p2", id: "plan-model" };
    const setModel = vi.fn(async () => ({ switched: true }));
    const session = {
      getPlanModeState: () => undefined,
      setPlanModeState: () => {},
      setPlanProposalHandler: vi.fn(),
      setGoalModeState: () => {},
      setModel,
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };
    const modelRegistry = makeModelRegistry();
    vi.spyOn(modelRegistry, "find").mockReturnValue(planModel as never);

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: makeRuntimeConfig({
        activeModelRef: { providerId: "p1", modelId: "m1" },
        planModelRef: { providerId: "p2", modelId: "plan-model" },
      }),
      modelRegistry,
    });

    await controller.setPrimaryMode({ primaryMode: "plan" });

    expect(setModel).toHaveBeenCalledWith(planModel, "plan");
  });

  it("restores the default model when leaving plan mode", async () => {
    const defaultModel = { provider: "cw:p1", id: "m1" };
    const setModel = vi.fn(async () => ({ switched: true }));
    const session = {
      getPlanModeState: () => undefined,
      setPlanModeState: () => {},
      setPlanProposalHandler: vi.fn(),
      setGoalModeState: () => {},
      setModel,
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };
    const modelRegistry = makeModelRegistry();
    vi.spyOn(modelRegistry, "find").mockReturnValue(defaultModel as never);

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "plan",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: "local://PLAN.md",
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: makeRuntimeConfig({
        activeModelRef: { providerId: "p1", modelId: "m1" },
        planModelRef: { providerId: "p2", modelId: "plan-model" },
      }),
      modelRegistry,
    });

    await controller.setPrimaryMode({ primaryMode: "build" });

    expect(setModel).toHaveBeenCalledWith(defaultModel, "default");
  });

  it("rejects enabling goal without an objective", async () => {
    const controller = createSessionControlsController({
      session: { goalRuntime: makeGoalRuntime() } as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
    });

    await expect(controller.setGoal({ enabled: true })).rejects.toThrow(
      "objective is required",
    );
  });

  it("creates a fresh goal when none exists", async () => {
    const goalRuntime = makeGoalRuntime();
    const controller = createSessionControlsController({
      session: { goalRuntime } as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
    });

    const next = await controller.setGoal({ enabled: true, objective: "Ship v1" });

    expect(next.goal.enabled).toBe(true);
    expect(next.goal.objective).toBe("Ship v1");
    expect(goalRuntime.createGoal).toHaveBeenCalledTimes(1);
    expect(goalRuntime.replaceGoal).not.toHaveBeenCalled();
    expect(goalRuntime.dropGoal).not.toHaveBeenCalled();
  });

  it("falls back to drop+create when a paused goal blocks createGoal", async () => {
    const goalRuntime = makeGoalRuntime({
      createGoal: vi.fn()
        .mockRejectedValueOnce(new Error("cannot create a new goal because this session already has a goal"))
        .mockResolvedValueOnce({ enabled: true, goal: { objective: "Ship v2", tokenBudget: undefined } }),
      replaceGoal: vi.fn().mockRejectedValue(new Error("cannot replace goal because no goal is active")),
    });

    const controller = createSessionControlsController({
      session: { goalRuntime } as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
    });

    const next = await controller.setGoal({ enabled: true, objective: "Ship v2" });

    expect(next.goal.enabled).toBe(true);
    expect(next.goal.objective).toBe("Ship v2");
    expect(goalRuntime.createGoal).toHaveBeenCalledTimes(2);
    expect(goalRuntime.replaceGoal).toHaveBeenCalledTimes(1);
    expect(goalRuntime.dropGoal).toHaveBeenCalledTimes(1);
  });

  it("replaces an active goal when createGoal reports one already exists", async () => {
    const goalRuntime = makeGoalRuntime({
      createGoal: vi.fn().mockRejectedValueOnce(
        new Error("cannot create a new goal because this session already has a goal"),
      ),
      replaceGoal: vi.fn().mockResolvedValueOnce({
        enabled: true,
        goal: { objective: "Ship v3", tokenBudget: undefined },
      }),
    });

    const controller = createSessionControlsController({
      session: { goalRuntime } as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
    });

    const next = await controller.setGoal({ enabled: true, objective: "Ship v3" });

    expect(next.goal.enabled).toBe(true);
    expect(next.goal.objective).toBe("Ship v3");
    expect(goalRuntime.createGoal).toHaveBeenCalledTimes(1);
    expect(goalRuntime.replaceGoal).toHaveBeenCalledTimes(1);
    expect(goalRuntime.dropGoal).not.toHaveBeenCalled();
  });

  it("registers a plan proposal handler when entering plan mode", async () => {
    const setPlanProposalHandler = vi.fn();
    let planModeState: { enabled: boolean; planFilePath: string } | undefined = undefined;
    const session = {
      getPlanModeState: () => planModeState,
      setPlanModeState: vi.fn((state: unknown) => {
        planModeState = (state as { enabled: boolean; planFilePath: string }) ?? undefined;
      }),
      setPlanProposalHandler,
      preparePlanForReview: vi.fn(),
      setModel: vi.fn(async () => ({ switched: true })),
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://my-plan.md",
      runtimeConfig: null,
      modelRegistry: null,
    });

    await controller.setPrimaryMode({ primaryMode: "plan" });

    expect(setPlanProposalHandler).toHaveBeenCalledTimes(1);
    expect(typeof setPlanProposalHandler.mock.calls[0][0]).toBe("function");
  });

  it("clears the plan proposal handler when leaving plan mode", async () => {
    const setPlanProposalHandler = vi.fn();
    const session = {
      getPlanModeState: () => ({ enabled: true, planFilePath: "local://PLAN.md" }),
      setPlanModeState: vi.fn(),
      setPlanProposalHandler,
      preparePlanForReview: vi.fn(),
      setModel: vi.fn(async () => ({ switched: true })),
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "plan",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: "local://PLAN.md",
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
    });

    await controller.setPrimaryMode({ primaryMode: "build" });

    expect(setPlanProposalHandler).toHaveBeenCalledWith(null);
  });

  it("proposal handler fires onPlanApprovalRequested with the SDK-resolved plan details", async () => {
    let registeredHandler: ((title: string) => Promise<unknown>) | null = null;
    const setPlanProposalHandler = vi.fn((handler) => {
      registeredHandler = handler;
    });
    const onPlanApprovalRequested = vi.fn();
    const preparePlanForReview = vi.fn(async (title: string) => ({
      content: [{ type: "text" as const, text: "Plan ready for review." }],
      details: {
        planFilePath: "local://auth-plan.md",
        title,
        planExists: true,
      },
    }));
    const planState = { enabled: true, planFilePath: "local://auth-plan.md" };
    const session = {
      getPlanModeState: () => planState,
      setPlanModeState: vi.fn(),
      setPlanProposalHandler,
      preparePlanForReview,
      setModel: vi.fn(async () => ({ switched: true })),
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://auth-plan.md",
      runtimeConfig: null,
      modelRegistry: null,
      onPlanApprovalRequested,
    });

    await controller.setPrimaryMode({ primaryMode: "plan" });
    expect(registeredHandler).not.toBeNull();

    const result = (await registeredHandler!("auth-token-refresh")) as {
      content: Array<{ text: string }>;
      details: { planExists: boolean };
    };

    expect(preparePlanForReview).toHaveBeenCalledWith("auth-token-refresh");
    expect(onPlanApprovalRequested).toHaveBeenCalledWith({
      planFilePath: "local://auth-plan.md",
      title: "auth-token-refresh",
    });
    expect(result.details.planExists).toBe(true);
  });

  it("onModeTransitionToBuild called when switching to build", async () => {
    const onModeTransitionToBuild = vi.fn(async () => undefined);
    const onPrimaryModeChange = vi.fn();
    const session = {
      getPlanModeState: () => ({ enabled: true, planFilePath: "local://PLAN.md" }),
      setPlanModeState: () => {},
      setPlanProposalHandler: vi.fn(),
      setGoalModeState: () => {},
      setModel: vi.fn(async () => ({ switched: true })),
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "plan",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: "local://PLAN.md",
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
      onModeTransitionToBuild,
      onPrimaryModeChange,
    });

    await controller.setPrimaryMode({ primaryMode: "build" });

    expect(onModeTransitionToBuild).toHaveBeenCalledTimes(1);
    expect(onPrimaryModeChange).toHaveBeenCalledWith("build");
  });

  it("onPrimaryModeChange called with plan when entering plan mode", async () => {
    const onPrimaryModeChange = vi.fn();
    const session = {
      getPlanModeState: () => undefined,
      setPlanModeState: () => {},
      setPlanProposalHandler: vi.fn(),
      setGoalModeState: () => {},
      setModel: vi.fn(async () => ({ switched: true })),
      goalRuntime: makeGoalRuntime(),
      abort: async () => {},
    };

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: () => {},
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
      onPrimaryModeChange,
    });

    await controller.setPrimaryMode({ primaryMode: "plan" });

    expect(onPrimaryModeChange).toHaveBeenCalledWith("plan");
  });

  it("re-bridges the session when approval policy changes so permission gates refresh", async () => {
    const bridgeObj = {
      capabilities: { requestPermission: true },
      requestPermission: vi.fn(),
    };
    const session = {
      getPlanModeState: () => undefined,
      setPlanModeState: vi.fn(),
      setPlanProposalHandler: vi.fn(),
      setModel: vi.fn(async () => ({ switched: true })),
      goalRuntime: makeGoalRuntime(),
      settings: { override: vi.fn() },
      getAllToolNames: () => ["bash", "edit", "read"],
      clientBridge: bridgeObj,
      setClientBridge: vi.fn(),
    };

    const controller = createSessionControlsController({
      session: session as never,
      getState: () => ({
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
      setState: vi.fn(),
      resolvePlanFilePath: () => "local://PLAN.md",
      runtimeConfig: null,
      modelRegistry: null,
      // Mirror index.js getControlsController.onApprovalPolicyChange without
      // importing the sidecar entrypoint (keeps the test node-env safe).
      onApprovalPolicyChange: async (policy) => {
        session.settings.override(
          "tools.approvalMode",
          policy === "yolo" ? "yolo" : "always-ask",
        );
        if (session.clientBridge) {
          session.setClientBridge(session.clientBridge);
        }
      },
    });

    const next = await controller.setApprovalPolicy({ policy: "yolo" });

    expect(next.approvalPolicy).toBe("yolo");
    expect(session.settings.override).toHaveBeenCalledWith(
      "tools.approvalMode",
      "yolo",
    );
    expect(session.setClientBridge).toHaveBeenCalledTimes(1);
    expect(session.setClientBridge).toHaveBeenCalledWith(bridgeObj);
  });

});
