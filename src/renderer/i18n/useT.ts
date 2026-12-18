import { useCallback } from "react";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { format } from "./format";
import { lookup } from "./lookup";
import type { TranslationKey } from "./keys";

export function useT() {
  const locale = useUiPreferencesStore((s) => s.locale);
  return useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      format(lookup(locale, key), vars),
    [locale],
  );
}
