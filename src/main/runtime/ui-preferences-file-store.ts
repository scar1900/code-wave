import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@shared/types/locale";
import {
  DEFAULT_EXTERNAL_SKILL_PROVIDERS,
  sanitizeExternalSkillProviderToggles,
  type ExternalSkillProviderToggles,
} from "@shared/contracts/skill-providers";

export type UiPreferences = {
  locale: Locale;
  lastView: "chat" | "settings" | "marketplace";
  lastProjectId?: string;
  windowBounds?: { width: number; height: number; x?: number; y?: number };
  composerApprovalPolicy?: "approval" | "yolo";
  externalSkillProviders?: ExternalSkillProviderToggles;
  /** 用户配置的 http/https 代理 URL;undefined = 从未设置,"" = 显式清除/直连。 */
  proxyUrl?: string;
};

const DEFAULT_PREFERENCES: UiPreferences = {
  locale: DEFAULT_LOCALE,
  lastView: "chat",
};

export class UiPreferencesFileStore {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async getPreferences(): Promise<UiPreferences> {
    const raw = await this.readRaw();
    if (!raw) {
      return DEFAULT_PREFERENCES;
    }
    return {
      locale: isLocale(raw.locale) ? raw.locale : DEFAULT_LOCALE,
      lastView:
        raw.lastView === "settings" || raw.lastView === "marketplace"
          ? raw.lastView
          : "chat",
      ...(typeof raw.lastProjectId === "string"
        ? { lastProjectId: raw.lastProjectId }
        : {}),
      ...(isWindowBounds(raw.windowBounds)
        ? { windowBounds: raw.windowBounds }
        : {}),
      ...(isApprovalPolicy(raw.composerApprovalPolicy)
        ? { composerApprovalPolicy: raw.composerApprovalPolicy }
        : {}),
      ...(typeof raw.proxyUrl === "string" && raw.proxyUrl !== ""
        ? { proxyUrl: raw.proxyUrl }
        : {}),
      ...(raw.externalSkillProviders !== undefined &&
      typeof raw.externalSkillProviders === "object" &&
      !Array.isArray(raw.externalSkillProviders)
        ? {
            externalSkillProviders: sanitizeExternalSkillProviderToggles(
              raw.externalSkillProviders,
            ),
          }
        : {}),
    };
  }

  async setPreferences(partial: Partial<UiPreferences>): Promise<UiPreferences> {
    const run = async (): Promise<UiPreferences> => {
      const current = await this.getPreferences();
      const next: UiPreferences = {
        locale: partial.locale ?? current.locale,
        lastView: partial.lastView ?? current.lastView,
        ...(partial.lastProjectId !== undefined
          ? { lastProjectId: partial.lastProjectId }
          : current.lastProjectId !== undefined
            ? { lastProjectId: current.lastProjectId }
            : {}),
        ...(partial.windowBounds !== undefined
          ? { windowBounds: partial.windowBounds }
          : current.windowBounds !== undefined
            ? { windowBounds: current.windowBounds }
            : {}),
        ...(partial.composerApprovalPolicy !== undefined
          ? { composerApprovalPolicy: partial.composerApprovalPolicy }
          : current.composerApprovalPolicy !== undefined
            ? { composerApprovalPolicy: current.composerApprovalPolicy }
            : {}),
        ...(partial.proxyUrl !== undefined
          ? { proxyUrl: partial.proxyUrl }
          : current.proxyUrl !== undefined
            ? { proxyUrl: current.proxyUrl }
            : {}),
        ...(partial.externalSkillProviders !== undefined
          ? {
              externalSkillProviders: sanitizeExternalSkillProviderToggles({
                ...(current.externalSkillProviders ?? DEFAULT_EXTERNAL_SKILL_PROVIDERS),
                ...partial.externalSkillProviders,
              }),
            }
          : current.externalSkillProviders !== undefined
            ? { externalSkillProviders: current.externalSkillProviders }
            : {}),
      };
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
      try {
        await writeFile(tempPath, JSON.stringify(next, null, 2), "utf8");
        await rename(tempPath, this.filePath);
      } finally {
        await rm(tempPath, { force: true }).catch(() => {});
      }
      return next;
    };
    const result = this.writeQueue.then(run, run);
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async getExternalSkillProviders(): Promise<ExternalSkillProviderToggles> {
    const prefs = await this.getPreferences();
    return prefs.externalSkillProviders ?? DEFAULT_EXTERNAL_SKILL_PROVIDERS;
  }

  async setExternalSkillProviders(
    partial: Partial<ExternalSkillProviderToggles>,
  ): Promise<ExternalSkillProviderToggles> {
    const next = await this.setPreferences({
      externalSkillProviders: partial as ExternalSkillProviderToggles,
    });
    return next.externalSkillProviders ?? DEFAULT_EXTERNAL_SKILL_PROVIDERS;
  }

  private async readRaw(): Promise<Record<string, unknown> | null> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw error;
    }
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      const truncated = trimToLastBalancedJson(raw);
      if (truncated === null) return null;
      try {
        return JSON.parse(truncated) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
}

function trimToLastBalancedJson(raw: string): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let lastTopLevelClose = -1;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) lastTopLevelClose = i;
    }
  }
  if (lastTopLevelClose <= 0) return null;
  return raw.slice(0, lastTopLevelClose + 1);
}

function isWindowBounds(value: unknown): value is UiPreferences["windowBounds"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const bounds = value as Record<string, unknown>;
  return (
    typeof bounds.width === "number" &&
    typeof bounds.height === "number" &&
    (bounds.x === undefined || typeof bounds.x === "number") &&
    (bounds.y === undefined || typeof bounds.y === "number")
  );
}

function isApprovalPolicy(
  value: unknown,
): value is "approval" | "yolo" {
  return value === "approval" || value === "yolo";
}
