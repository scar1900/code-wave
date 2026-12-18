import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

type BrowserProfileEntry = {
  id?: string;
  default?: boolean;
  created_at?: string;
  cdp_url?: string;
  [key: string]: unknown;
};

type LlmEntry = {
  id?: string;
  default?: boolean;
  created_at?: string;
  api_key?: string;
  [key: string]: unknown;
};

type AgentEntry = {
  id?: string;
  default?: boolean;
  created_at?: string;
  [key: string]: unknown;
};

type BrowserUseConfig = {
  browser_profile?: Record<string, BrowserProfileEntry>;
  llm?: Record<string, LlmEntry>;
  agent?: Record<string, AgentEntry>;
  [key: string]: unknown;
};

/** Placeholder api_key browser-use writes by default; must never persist. */
const PLACEHOLDER_API_KEY = "your-openai-api-key-here";

/**
 * Upserts the default browser_profile entry of browser-use's managed config
 * (see https://docs.browser-use.com) so its CDP attach points at Code Wave's
 * Electron remote-debugging endpoint, and ensures the file is a complete
 * three-section config (`browser_profile`, `llm`, `agent`).
 *
 * The three-section shape is required because browser-use's
 * load_and_migrate_config (config.py) treats the file as valid only when all
 * three sections exist; otherwise it rebuilds the whole file via
 * create_default_config(), dropping unknown fields — including our cdp_url —
 * and browser-use then launches its own Chrome instead of attaching. Code
 * Wave manages `llm`/`agent` only to keep that validator satisfied: it seeds
 * a bare default entry when none exists and strips browser-use's placeholder
 * api_key ("your-openai-api-key-here") if present; the real key is injected
 * via env at runtime and never lands in this file. Other profiles, entries,
 * and top-level keys are left untouched.
 */
export async function writeBrowserUseProfileConfig(
  configDir: string,
  cdpUrl: string,
): Promise<void> {
  const filePath = join(configDir, "config.json");
  let config: BrowserUseConfig = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      config = parsed as BrowserUseConfig;
    }
  } catch {
    // Missing or invalid config — start from a fresh object.
  }

  // browser_profile: keep the existing upsert semantics for the default entry.
  const profiles: Record<string, BrowserProfileEntry> = {
    ...(typeof config.browser_profile === "object" &&
    config.browser_profile !== null &&
    !Array.isArray(config.browser_profile)
      ? config.browser_profile
      : {}),
  };
  let profileKey: string | null = null;
  for (const [key, profile] of Object.entries(profiles)) {
    if (profile && typeof profile === "object" && profile.default === true) {
      profileKey = key;
      break;
    }
  }
  const key = profileKey ?? randomUUID();
  const existingProfile = profiles[key];
  profiles[key] = {
    ...existingProfile,
    id: typeof existingProfile?.id === "string" ? existingProfile.id : key,
    default: true,
    created_at:
      typeof existingProfile?.created_at === "string"
        ? existingProfile.created_at
        : new Date().toISOString(),
    cdp_url: cdpUrl,
  };

  // llm: seed a bare default entry if none exists; never persist secrets.
  const llmEntries: Record<string, LlmEntry> = {
    ...(typeof config.llm === "object" && config.llm !== null && !Array.isArray(config.llm)
      ? config.llm
      : {}),
  };
  let llmKey: string | null = null;
  for (const [entryKey, entry] of Object.entries(llmEntries)) {
    if (entry && typeof entry === "object" && entry.default === true) {
      llmKey = entryKey;
      break;
    }
  }
  if (llmKey === null) {
    const id = randomUUID();
    llmEntries[id] = { id, default: true, created_at: new Date().toISOString() };
  } else if (llmEntries[llmKey]?.api_key === PLACEHOLDER_API_KEY) {
    const { api_key: _placeholder, ...rest } = llmEntries[llmKey];
    llmEntries[llmKey] = rest;
  }

  // agent: seed a bare default entry if none exists.
  const agentEntries: Record<string, AgentEntry> = {
    ...(typeof config.agent === "object" && config.agent !== null && !Array.isArray(config.agent)
      ? config.agent
      : {}),
  };
  let agentHasDefault = false;
  for (const entry of Object.values(agentEntries)) {
    if (entry && typeof entry === "object" && entry.default === true) {
      agentHasDefault = true;
      break;
    }
  }
  if (!agentHasDefault) {
    const id = randomUUID();
    agentEntries[id] = { id, default: true, created_at: new Date().toISOString() };
  }

  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    `${JSON.stringify(
      {
        ...config,
        browser_profile: profiles,
        llm: llmEntries,
        agent: agentEntries,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}
