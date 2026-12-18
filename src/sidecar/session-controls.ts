import type { Model } from "@oh-my-pi/pi-ai";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import type {
  ApprovalPolicyUi,
  SessionControlsState,
  SetApprovalPolicyInput,
  SetSessionGoalInput,
  SetSessionLoopInput,
  SetSessionModeInput,
} from "@shared/contracts/ipc";
import type { ConfiguredModelRef, ResolvedGlobalRuntimeConfig } from "@shared/types/provider";
import {
  buildModelLookup,
  resolveConfiguredModelRef,
} from "./runtime-model-directory";

type GoalRuntimeResult = {
  enabled: boolean;
  goal: {
    objective: string;
    tokenBudget?: number;
  };
};

type GoalRuntimeLike = {
  createGoal: (input: {
    objective: string;
    tokenBudget?: number;
  }) => Promise<GoalRuntimeResult>;
  replaceGoal: (input: {
    objective: string;
    tokenBudget?: number;
  }) => Promise<GoalRuntimeResult>;
  dropGoal: () => Promise<unknown>;
};

async function resolveEnabledGoal(
  goalRuntime: GoalRuntimeLike,
  input: { objective: string; tokenBudget?: number },
): Promise<GoalRuntimeResult> {
  try {
    return await goalRuntime.createGoal(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("already has a goal")) {
      throw error;
    }
  }
  try {
    return await goalRuntime.replaceGoal(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("no goal is active")) {
      throw error;
    }
  }
  await goalRuntime.dropGoal();
  return await goalRuntime.createGoal(input);
}

type PlanModeStateSnapshot = {
  enabled: boolean;
  planFilePath: string;
  workflow?: "parallel" | "iterative";
  reentry?: boolean;
};

type PlanProposalResult = {
  content: Array<{ type: "text"; text: string }>;
  details?: { planFilePath: string; title: string; planExists?: boolean };
};

type PlanProposalHandler = (title: string) => Promise<unknown>;

type SessionLike = {
  getPlanModeState: () => PlanModeStateSnapshot | undefined;
  setPlanModeState: (state: unknown) => void;
  setPlanProposalHandler: (handler: PlanProposalHandler | null) => void;
  preparePlanForReview: (title: string) => Promise<PlanProposalResult>;
  setModel: (model: Model, role?: string) => Promise<{ switched: boolean }>;
  goalRuntime: {
    createGoal: (input: {
      objective: string;
      tokenBudget?: number;
    }) => Promise<{
      enabled: boolean;
      goal: {
        objective: string;
        tokenBudget?: number;
      };
    }>;
    replaceGoal: (input: {
      objective: string;
      tokenBudget?: number;
    }) => Promise<{
      enabled: boolean;
      goal: {
        objective: string;
        tokenBudget?: number;
      };
    }>;
    pauseGoal: () => Promise<unknown>;
    dropGoal: () => Promise<unknown>;
  };
  abort: (input: { reason: string }) => Promise<void>;
};

export function createSessionControlsController(options: {
  session: SessionLike;
  getState: () => SessionControlsState;
  setState: (next: SessionControlsState) => void;
  resolvePlanFilePath: () => string;
  runtimeConfig: ResolvedGlobalRuntimeConfig | null;
  modelRegistry: ModelRegistry | null;
  onLoopChange?: (
    next: SessionControlsState["loop"],
  ) => Promise<void> | void;
  onApprovalPolicyChange?: (
    policy: ApprovalPolicyUi,
  ) => Promise<void> | void;
  onPlanApprovalRequested?: (details: {
    planFilePath: string;
    title: string;
  }) => void;
  onModeTransitionToBuild?: () => Promise<void> | void;
  /** 主模式切换后通知（用于 sidecar 向扩展同步 plan/build 状态）。 */
  onPrimaryModeChange?: (mode: "plan" | "build") => void;
}) {
  async function applyModelRefForRole(
    role: "default" | "plan",
    ref: ConfiguredModelRef | null | undefined,
  ): Promise<void> {
    if (!ref || !options.runtimeConfig || !options.modelRegistry) return;

    const lookup = buildModelLookup(options.runtimeConfig.providers);
    const resolved = resolveConfiguredModelRef(lookup, ref);
    if (!resolved) {
      process.stderr.write(
        `[session-controls] unable to resolve ${role} model ref: ${ref.providerId}:${ref.modelId}\n`,
      );
      return;
    }

    const targetModel = options.modelRegistry.find(
      resolved.provider.runtimeProviderKey,
      resolved.model.modelName,
    );
    if (!targetModel) {
      process.stderr.write(
        `[session-controls] ${role} model not registered in runtime: ${resolved.provider.runtimeProviderKey}/${resolved.model.modelName}\n`,
      );
      return;
    }

    await options.session.setModel(targetModel, role);
  }

  function buildPlanProposalHandler(): PlanProposalHandler {
    return async (title) => {
      // The SDK validates the plan artifact and resolves the title; the result
      // is what the agent sees as the `xd://propose` write outcome.
      const result = await options.session.preparePlanForReview(title);
      const details = result.details;
      options.onPlanApprovalRequested?.({
        planFilePath:
          details?.planFilePath ??
          options.session.getPlanModeState()?.planFilePath ??
          "",
        title: details?.title ?? title,
      });
      return result;
    };
  }

  return {
    async setPrimaryMode(
      input: SetSessionModeInput,
    ): Promise<SessionControlsState> {
      const current = options.getState();
      if (input.primaryMode === "plan") {
        const planFilePath =
          current.activePlanFilePath ?? options.resolvePlanFilePath();
        options.session.setPlanModeState({
          enabled: true,
          planFilePath,
          workflow: "parallel",
          reentry: current.primaryMode === "plan",
        });
        const next: SessionControlsState = {
          ...current,
          primaryMode: "plan",
          goal: { enabled: false, objective: null },
          loop: { enabled: false, prompt: null, limitLabel: null },
          activePlanFilePath: planFilePath,
        };
        options.setState(next);
        await applyModelRefForRole(
          "plan",
          options.runtimeConfig?.routing.assignments.plan,
        );
        options.session.setPlanProposalHandler(buildPlanProposalHandler());
        options.onPrimaryModeChange?.("plan");
        return next;
      }
      options.session.setPlanProposalHandler(null);

      options.session.setPlanModeState(undefined);
      const next: SessionControlsState = {
        ...current,
        primaryMode: "build",
        activePlanFilePath: current.activePlanFilePath,
      };
      options.setState(next);
      await applyModelRefForRole(
        "default",
        options.runtimeConfig?.activeModelRef,
      );
      options.onPrimaryModeChange?.("build");
      await options.onModeTransitionToBuild?.();
      return next;
    },

    async setGoal(
      input: SetSessionGoalInput,
    ): Promise<SessionControlsState> {
      const current = options.getState();
      if (current.primaryMode === "plan") {
        throw new Error(
          "goal mode is unavailable while plan mode is active",
        );
      }
      if (input.enabled) {
        const objective = input.objective?.trim();
        if (!objective) {
          throw new Error("objective is required");
        }
        const state = await resolveEnabledGoal(options.session.goalRuntime, {
          objective,
          tokenBudget: input.tokenBudget,
        });
        const next: SessionControlsState = {
          ...current,
          goal: {
            enabled: state.enabled,
            objective: state.goal.objective,
            tokenBudget: state.goal.tokenBudget,
          },
        };
        options.setState(next);
        return next;
      }

      await options.session.goalRuntime.pauseGoal();
      const next: SessionControlsState = {
        ...current,
        goal: { enabled: false, objective: null },
      };
      options.setState(next);
      return next;
    },

    async setLoop(
      input: SetSessionLoopInput,
    ): Promise<SessionControlsState> {
      const current = options.getState();
      if (current.primaryMode === "plan") {
        throw new Error(
          "loop mode is unavailable while plan mode is active",
        );
      }
      const next: SessionControlsState = {
        ...current,
        loop: {
          enabled: input.enabled,
          prompt: input.prompt ?? current.loop.prompt,
          limitLabel: input.limitLabel ?? current.loop.limitLabel,
        },
      };
      await options.onLoopChange?.(next.loop);
      options.setState(next);
      return next;
    },

    async setApprovalPolicy(
      input: SetApprovalPolicyInput,
    ): Promise<SessionControlsState> {
      const current = options.getState();
      const next: SessionControlsState = {
        ...current,
        approvalPolicy: input.policy,
      };
      options.setState(next);
      await options.onApprovalPolicyChange?.(input.policy);
      return next;
    },

    async abortCurrentTurn(): Promise<void> {
      await options.session.abort({ reason: "Interrupted by user" });
    },
  };
}
