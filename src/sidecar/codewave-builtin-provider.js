import * as path from "node:path";
import * as fs from "node:fs";
import { registerProvider } from "@oh-my-pi/pi-coding-agent/capability";
import { skillCapability } from "@oh-my-pi/pi-coding-agent/capability/skill";
import { scanSkillsFromDir } from "@oh-my-pi/pi-coding-agent/discovery/helpers";

const PROVIDER_ID = "codewave-builtin";
const DISPLAY_NAME = "Code Wave Built-in";
const PRIORITY = 90;

let currentToggles = {};

/**
 * @param {Record<string, boolean>} toggles
 */
export function setBuiltinSkillToggles(toggles) {
  currentToggles = toggles ?? {};
}

/**
 * @param {{ home: string; cwd: string; env: Record<string, string> }} ctx
 * @param {string} [resourcesPath]
 * @returns {Promise<{ items: { name: string }[]; warnings?: unknown[] }>}
 */
export async function loadBuiltinSkills(ctx, resourcesPath = process.env.CODEWAVE_RESOURCES_PATH) {
  if (!resourcesPath) return { items: [] };

  const manifestPath = path.join(resourcesPath, "builtin-skills", "manifest.json");
  let manifestRaw;
  try {
    manifestRaw = await fs.promises.readFile(manifestPath, "utf8");
  } catch {
    return { items: [] };
  }

  const manifest = JSON.parse(manifestRaw);
  const items = [];
  const warnings = [];

  for (const skillDef of manifest.skills ?? []) {
    const dir = path.join(resourcesPath, "builtin-skills", skillDef.dir);
    if (skillDef.scope === "system" || currentToggles[skillDef.id] === true) {
      const result = await scanSkillsFromDir(ctx, {
        dir,
        providerId: PROVIDER_ID,
        // Built-in layout keeps SKILL.md directly under the skill dir (needs includeSelf);
        // level "user" is the SDK union value — system/project gating is already done by
        // manifest scope + toggles above.
        level: "user",
        includeSelf: true,
      });
      items.push(...result.items);
      warnings.push(...(result.warnings ?? []));
    }
  }

  return {
    items,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

registerProvider(skillCapability.id, {
  id: PROVIDER_ID,
  displayName: DISPLAY_NAME,
  description: "Load built-in skills from the Code Wave installation",
  priority: PRIORITY,
  load: loadBuiltinSkills,
});
