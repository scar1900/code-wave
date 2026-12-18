export const OHMYPI_NATIVE_PROVIDER_IDS = [
  "native",
  "builtin-defaults",
  "omp-plugins",
  "omp-managed",
  "mcp-json",
  "agents-md",
  "ssh-json",
  "codewave",
  "codewave-builtin",
] as const;

export const EXTERNAL_SKILL_PROVIDER_IDS = [
  "claude",
  "codex",
  "cursor",
  "gemini",
  "cline",
  "windsurf",
  "vscode",
  "github",
  "opencode",
  "claude-plugins",
  "agents",
] as const;

export type ExternalSkillProviderId = (typeof EXTERNAL_SKILL_PROVIDER_IDS)[number];

export type ExternalSkillProviderToggles = Record<ExternalSkillProviderId, boolean>;

export const DEFAULT_EXTERNAL_SKILL_PROVIDERS: ExternalSkillProviderToggles =
  Object.fromEntries(
    EXTERNAL_SKILL_PROVIDER_IDS.map((id) => [id, false]),
  ) as ExternalSkillProviderToggles;

export function computeDisabledProviders(
  allKnownProviderIds: readonly string[],
  toggles: Partial<ExternalSkillProviderToggles>,
): string[] {
  const native = new Set<string>(OHMYPI_NATIVE_PROVIDER_IDS);
  const enabledExternal = new Set<string>(
    EXTERNAL_SKILL_PROVIDER_IDS.filter((id) => toggles[id] === true),
  );
  return allKnownProviderIds.filter((id) => !native.has(id) && !enabledExternal.has(id));
}

export function isExternalSkillProviderId(value: unknown): value is ExternalSkillProviderId {
  return (
    typeof value === "string" &&
    (EXTERNAL_SKILL_PROVIDER_IDS as readonly string[]).includes(value)
  );
}

export function sanitizeExternalSkillProviderToggles(
  value: unknown,
): ExternalSkillProviderToggles {
  const result: ExternalSkillProviderToggles = { ...DEFAULT_EXTERNAL_SKILL_PROVIDERS };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return result;
  }
  const record = value as Record<string, unknown>;
  for (const id of EXTERNAL_SKILL_PROVIDER_IDS) {
    if (typeof record[id] === "boolean") {
      result[id] = record[id];
    }
  }
  return result;
}
