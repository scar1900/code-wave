const FALLBACK_PLAN_FILE_PATH = "local://PLAN.md";

/**
 * Builds the guidance text that must be recorded in the compaction summary so
 * the resuming model knows plan mode is still active after compaction.
 *
 * @param activePlanFilePath - absolute path of the active plan file, or null
 *   to fall back to the conventional `local://PLAN.md` location.
 */
export function buildPlanModeCompactionGuidance(
  activePlanFilePath: string | null,
): string {
  const planFilePath = activePlanFilePath ?? FALLBACK_PLAN_FILE_PATH;
  return `The session is currently in PLAN MODE: read-only exploration and planning. The agent must not edit working-tree files; the only writable artifact is the plan file. Record this explicitly in the summary under "## Constraints & Preferences" as: "Session is in PLAN MODE (read-only planning; do not edit working-tree files; plan file: ${planFilePath}; turns must end via asking the user or submitting the plan for approval, not implementation)." The resuming model relies on this summary to know plan mode is still active.`;
}

/**
 * Resolves the compaction options for a session. In plan mode the guidance
 * text is attached as `internalGuidance` so it lands in the compacted
 * context; in build mode the options stay byte-for-byte `{ mode: "soft" }`
 * with no extra property.
 */
export function resolvePlanCompactionOptions(
  primaryMode: "plan" | "build",
  activePlanFilePath: string | null,
): { mode: "soft" } | { mode: "soft"; internalGuidance: string } {
  if (primaryMode !== "plan") {
    return { mode: "soft" };
  }
  return {
    mode: "soft",
    internalGuidance: buildPlanModeCompactionGuidance(activePlanFilePath),
  };
}

/**
 * Re-injects the SDK's official plan-mode-active directive into the compacted
 * context after a compaction. `deliverAs: "nextTurn"` only queues a hidden
 * message in both the idle and streaming states without triggering a new
 * turn, so the resuming model starts from a context that still declares plan
 * mode. If the SDK session lacks `sendPlanModeContext` (older SDK), this
 * silently degrades and the steer layer provides the fallback.
 */
export async function reinstatePlanModeContextAfterCompaction(
  session:
    | {
        sendPlanModeContext?: (options?: {
          deliverAs?: "steer" | "followUp" | "nextTurn";
        }) => Promise<void>;
      }
    | undefined
    | null,
): Promise<void> {
  if (typeof session?.sendPlanModeContext !== "function") {
    return;
  }
  await session.sendPlanModeContext({ deliverAs: "nextTurn" });
}
