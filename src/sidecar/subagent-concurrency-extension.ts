// Remind the main agent of the parallel-subagent cap on every LLM loop.
// Armed only when the main session EventBus emits the concurrency config —
// nested subagent sessions load this same module but stay unarmed.
import type { ExtensionFactory } from "@oh-my-pi/pi-coding-agent";
import {
  MAX_PARALLEL_SUBAGENTS_DEFAULT,
  normalizeMaxParallelSubagents,
} from "@shared/types/provider";
import { getPromptOverrides } from "./prompt-overrides.js";

export const SUBAGENT_CONCURRENCY_EVENT = "codewave:subagent-concurrency";

function buildSteerContent(max: number): string {
  const template = getPromptOverrides().subagentConcurrency?.steer;
  if (typeof template === "string" && template.trim().length > 0) {
    return template.replaceAll("{{max}}", String(max));
  }
  return [
    "<code-wave-subagent-concurrency>",
    `At most ${max} subagents may run concurrently.`,
    "Additional spawns queue; do not treat queued work as already parallel.",
    `Dispatch in waves of ≤${max}, wait with job poll for free slots, then continue.`,
    "Prefer fewer broader subagents over a large fan-out.",
    "</code-wave-subagent-concurrency>",
  ].join("\n");
}

const subagentConcurrencyExtension: ExtensionFactory = (api) => {
  let armed = false;
  let max = MAX_PARALLEL_SUBAGENTS_DEFAULT;

  api.events.on(SUBAGENT_CONCURRENCY_EVENT, (payload: unknown) => {
    if (!payload || typeof payload !== "object" || !("max" in payload)) {
      return;
    }
    max = normalizeMaxParallelSubagents((payload as { max: unknown }).max);
    armed = true;
  });

  api.on("before_agent_start", () => {
    if (!armed) {
      return;
    }
    return {
      message: {
        customType: "codewave-subagent-concurrency-steer",
        content: buildSteerContent(max),
        display: false,
        attribution: "agent",
      },
    };
  });
};

export default subagentConcurrencyExtension;
