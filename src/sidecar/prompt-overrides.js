import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

let cached = null;

/**
 * Load and cache the prompt-overrides.json sitting next to this module.
 *
 * The JSON has two top-level keys:
 * - `default.appendSystemPrompt` — passed to createAgentSession({ appendSystemPrompt }).
 * - `plan.steer` — injected as a hidden sendCustomMessage before each prompt in plan mode.
 *
 * Returns `{}` on read/parse failure so callers degrade to no-injection
 * instead of crashing the session bootstrap. The shape is simple enough
 * that missing keys naturally become `undefined` via optional chaining.
 *
 * @returns {{ default?: { appendSystemPrompt?: string }, plan?: { steer?: string } }}
 */
export function getPromptOverrides() {
  if (cached) return cached;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(here, "prompt-overrides.json"), "utf-8");
    cached = JSON.parse(raw);
  } catch {
    cached = {};
  }
  return cached;
}

/** Reset the cache. Intended for tests only. */
export function _resetPromptOverridesCache() {
  cached = null;
}
