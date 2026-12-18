import { describe, expect, it } from "vitest";
import {
  computeDisabledProviders,
  DEFAULT_EXTERNAL_SKILL_PROVIDERS,
  EXTERNAL_SKILL_PROVIDER_IDS,
  OHMYPI_NATIVE_PROVIDER_IDS,
  sanitizeExternalSkillProviderToggles,
} from "./skill-providers";

const ALL_KNOWN = [...OHMYPI_NATIVE_PROVIDER_IDS, ...EXTERNAL_SKILL_PROVIDER_IDS];

describe("OHMYPI_NATIVE_PROVIDER_IDS", () => {
  it("includes codewave provider id", () => {
    expect(OHMYPI_NATIVE_PROVIDER_IDS).toContain("codewave");
  });

  it("includes codewave-builtin provider id", () => {
    expect(OHMYPI_NATIVE_PROVIDER_IDS).toContain("codewave-builtin");
  });
});

describe("computeDisabledProviders", () => {
  it("disables every external provider when toggles are empty", () => {
    const disabled = computeDisabledProviders(ALL_KNOWN, {});
    expect(disabled.sort()).toEqual([...EXTERNAL_SKILL_PROVIDER_IDS].sort());
    for (const id of OHMYPI_NATIVE_PROVIDER_IDS) {
      expect(disabled).not.toContain(id);
    }
  });

  it("disables every external provider when all toggles are false", () => {
    const disabled = computeDisabledProviders(ALL_KNOWN, DEFAULT_EXTERNAL_SKILL_PROVIDERS);
    expect(disabled.sort()).toEqual([...EXTERNAL_SKILL_PROVIDER_IDS].sort());
  });

  it("disables nothing when all external toggles are true", () => {
    const allOn = Object.fromEntries(
      EXTERNAL_SKILL_PROVIDER_IDS.map((id) => [id, true]),
    ) as Record<string, boolean>;
    const disabled = computeDisabledProviders(ALL_KNOWN, allOn);
    expect(disabled).toEqual([]);
  });

  it("only enables the providers explicitly toggled on", () => {
    const disabled = computeDisabledProviders(ALL_KNOWN, { claude: true, codex: true });
    expect(disabled).not.toContain("claude");
    expect(disabled).not.toContain("codex");
    expect(disabled).toContain("cursor");
    expect(disabled).toContain("gemini");
    expect(disabled).toContain("claude-plugins");
    for (const id of OHMYPI_NATIVE_PROVIDER_IDS) {
      expect(disabled).not.toContain(id);
    }
  });

  it("falls back to disabling unknown providers reported by the SDK", () => {
    const disabled = computeDisabledProviders(
      [...ALL_KNOWN, "future-cli", "experimental-tool"],
      { claude: true },
    );
    expect(disabled).toContain("future-cli");
    expect(disabled).toContain("experimental-tool");
    expect(disabled).not.toContain("claude");
    for (const id of OHMYPI_NATIVE_PROVIDER_IDS) {
      expect(disabled).not.toContain(id);
    }
  });

  it("never disables native providers even with weird toggles", () => {
    const disabled = computeDisabledProviders(ALL_KNOWN, {
      claude: true,
      // native ids in toggles must not affect the result
      // (these aren't valid keys but Partial<> allows loose input via casts in callers)
    });
    for (const id of OHMYPI_NATIVE_PROVIDER_IDS) {
      expect(disabled).not.toContain(id);
    }
  });

  it("never disables the codewave native provider", () => {
    const disabled = computeDisabledProviders(
      [...OHMYPI_NATIVE_PROVIDER_IDS, ...EXTERNAL_SKILL_PROVIDER_IDS],
      {},
    );
    expect(disabled).not.toContain("codewave");
  });

  it("never disables the codewave-builtin native provider", () => {
    expect(computeDisabledProviders(["codewave", "codewave-builtin", "claude"], {})).toEqual([
      "claude",
    ]);
  });
});

describe("sanitizeExternalSkillProviderToggles", () => {
  it("returns defaults for nullish input", () => {
    expect(sanitizeExternalSkillProviderToggles(null)).toEqual(DEFAULT_EXTERNAL_SKILL_PROVIDERS);
    expect(sanitizeExternalSkillProviderToggles(undefined)).toEqual(DEFAULT_EXTERNAL_SKILL_PROVIDERS);
  });

  it("drops unknown keys", () => {
    const sanitized = sanitizeExternalSkillProviderToggles({
      claude: true,
      "future-cli": true,
      bogus: "not-a-bool",
    });
    expect(sanitized.claude).toBe(true);
    expect(Object.keys(sanitized).sort()).toEqual(
      [...EXTERNAL_SKILL_PROVIDER_IDS].sort(),
    );
  });

  it("fills missing keys with false", () => {
    const sanitized = sanitizeExternalSkillProviderToggles({ codex: true });
    expect(sanitized.codex).toBe(true);
    expect(sanitized.claude).toBe(false);
    expect(sanitized.cursor).toBe(false);
  });

  it("ignores non-boolean values", () => {
    const sanitized = sanitizeExternalSkillProviderToggles({
      claude: "true",
      codex: 1,
      gemini: true,
    });
    expect(sanitized.claude).toBe(false);
    expect(sanitized.codex).toBe(false);
    expect(sanitized.gemini).toBe(true);
  });
});
