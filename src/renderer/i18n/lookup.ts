import type { Locale } from "@shared/types/locale";
import { DICTIONARIES } from "./locales";

function readDotPath(dict: unknown, key: string): string | undefined {
  const parts = key.split(".");
  let cursor: unknown = dict;
  for (const part of parts) {
    if (typeof cursor !== "object" || cursor === null) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === "string" ? cursor : undefined;
}

export function lookup(locale: Locale, key: string): string {
  const direct = readDotPath(DICTIONARIES[locale], key);
  if (direct !== undefined) {
    return direct;
  }
  if (locale !== "zh-CN") {
    const fallback = readDotPath(DICTIONARIES["zh-CN"], key);
    if (fallback !== undefined) {
      return fallback;
    }
  }
  console.warn(`[i18n] missing key: ${key}`);
  return key;
}
