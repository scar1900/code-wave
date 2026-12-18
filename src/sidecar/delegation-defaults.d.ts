import type { ApprovalPolicyUi, SessionControlsState } from "@shared/contracts/ipc";
import type { StreamingBehavior } from "@shared/contracts/ipc";

export type SidecarSettings = {
  override: (path: string, value: unknown) => void;
  overrideModelRoles: (roles: Record<string, string>) => void;
  get: (path: string) => unknown;
};

export type OrchestrateSteeringMessage = {
  customType: "orchestrate-notice";
  content: string;
  display: false;
  attribution: "user";
};

export function createSidecarSettings(options: {
  approvalPolicy: ApprovalPolicyUi;
  roles: Record<string, string>;
  externalSkillProviders?: Record<string, unknown>;
  mainAgentOrchestrator?: boolean;
  maxParallelSubagents?: number;
  agentModelOverrides?: Record<string, string>;
  autoThreshold: 0.6 | 0.7 | 0.8;
  appendOnlyContext?: boolean;
  projectMemory?: { enabled: boolean };
}): SidecarSettings;

export function createOrchestrateSteeringMessage(
  tools: readonly string[],
): OrchestrateSteeringMessage;

export function maybeInjectBuildModeOrchestrateSteer(options: {
  session: {
    sendCustomMessage: (
      message: OrchestrateSteeringMessage,
      options?: { deliverAs: StreamingBehavior },
    ) => Promise<boolean> | boolean;
    isStreaming?: boolean;
    getEnabledToolNames?: () => string[];
    getActiveToolNames?: () => string[];
  };
  primaryMode: SessionControlsState["primaryMode"];
  input: string;
  mainAgentOrchestrator?: boolean;
  deliverAs?: StreamingBehavior;
}): Promise<boolean>;
