import { Settings } from "@oh-my-pi/pi-coding-agent";
import { getAllProvidersInfo } from "@oh-my-pi/pi-coding-agent/capability";
import {
  containsOrchestrate,
  renderOrchestrateNotice,
} from "@oh-my-pi/pi-coding-agent/modes/orchestrate";
import { normalizeMaxParallelSubagents } from "../shared/types/provider";
import { applySidecarApprovalSettings } from "./approval-settings";
import { computeDisabledProviders } from "../shared/contracts/skill-providers";

export function createSidecarSettings({
  approvalPolicy,
  roles,
  externalSkillProviders,
  mainAgentOrchestrator,
  maxParallelSubagents,
  agentModelOverrides = {},
  autoThreshold,
  appendOnlyContext,
  projectMemory = { enabled: true },
}) {
  const allKnownProviderIds = getAllProvidersInfo().map((p) => p.id);
  const disabledProviders = computeDisabledProviders(
    allKnownProviderIds,
    externalSkillProviders ?? {},
  );
  const concurrency = normalizeMaxParallelSubagents(maxParallelSubagents);

  const settings = Settings.isolated({
    "task.eager": mainAgentOrchestrator === false ? "default" : "preferred",
    "task.maxConcurrency": concurrency,
    "disabledProviders": disabledProviders,
    "skills.enableSkillCommands": true,
    // Enable built-in tools that are off by default so the SDK exposes them in
    // the active tool set. Actual usability still depends on external deps or
    // model capabilities (e.g. inspect_image needs a vision-capable model).
    "github.enabled": true,
    "checkpoint.enabled": true,
    "inspect_image.enabled": true,
    "vault.enabled": true,
    // Code Wave injects the orchestrate steer itself for every build-mode
    // prompt, so disable the SDK's keyword-triggered auto-injection to avoid
    // emitting duplicate notices for prompts that already mention the keyword.
    "magicKeywords.orchestrate": false,
    // 关闭 SDK 原生 browser 工具:同时阻止 filterBrowserMCPServers 按 BROWSER_MCP_NAMES 丢弃内置的 browser-use MCP 服务器;内置浏览器统一由 browser-use MCP 操作。
    "browser.enabled": false,
    // Ordered context-maintenance methods (compaction.methodOrder replaced
    // the legacy compaction.strategy key). "remote" uses provider-native
    // server compaction on supported OpenAI-compatible routes; "soft" falls
    // back to a local compaction-model summary (see compaction-model.js).
    // snapcompact is deliberately excluded: it requires a vision model.
    "compaction.enabled": true,
    "compaction.methodOrder": ["remote", "soft"],
    "compaction.thresholdPercent": Math.round(autoThreshold * 100),
    // Quality defaults adopted from SDK 18.x (no UI toggle): repair edits
    // that break a file's AST via the smol model, and classify text-only
    // unexpected stops with a small model (falls back to mechanical).
    "edit.autoRepair.enabled": true,
    "features.unexpectedStopDetection": "smart",
    // Friction-gated project decision memory (architecture/product/style).
    // Assembled at session construction; takes effect on the next session.
    "memory.backend": projectMemory.enabled !== false ? "sharpshooter" : "off",
    "compaction.supersedeReads": true,
    "compaction.dropUseless": true,
    "compaction.autoContinue": true,
    "compaction.midTurnEnabled": true,
    // When the cache-boost toggle is on, pin the SDK to its append-only
    // context mode so the frozen system prompt + tools byte prefix keeps
    // hitting the provider's prefix cache. Omitted (or false) lets the SDK
    // use its default "auto" strategy.
    ...(appendOnlyContext === true ? { "provider.appendOnlyContext": "on" } : {}),
  });

  // Keep the ACP permission gate active so Code Wave can surface its own
  // approval dialog, but disable the duplicate SDK wrapper gate for the same
  // ACP-protected tools.
  applySidecarApprovalSettings(settings, {
    policy: approvalPolicy,
  });
  settings.overrideModelRoles(roles);
  if (Object.keys(agentModelOverrides).length > 0) {
    settings.override("task.agentModelOverrides", agentModelOverrides);
  }

  return settings;
}

export function createOrchestrateSteeringMessage(tools) {
  return {
    customType: "orchestrate-notice",
    content: renderOrchestrateNotice({ tools }),
    display: false,
    attribution: "user",
  };
}

export async function maybeInjectBuildModeOrchestrateSteer({
  session,
  primaryMode,
  input,
  mainAgentOrchestrator,
  deliverAs,
}) {
  if (session.isStreaming && !deliverAs) {
    return false;
  }

  if (mainAgentOrchestrator === false) {
    return false;
  }

  if (primaryMode !== "build") {
    return false;
  }

  if (containsOrchestrate(input)) {
    return false;
  }

  const tools =
    session.getEnabledToolNames?.() ?? session.getActiveToolNames?.() ?? [];

  if (deliverAs) {
    await session.sendCustomMessage(
      createOrchestrateSteeringMessage(tools),
      { deliverAs },
    );
    return true;
  }

  await session.sendCustomMessage(createOrchestrateSteeringMessage(tools));
  return true;
}
