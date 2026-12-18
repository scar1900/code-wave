import { useEffect, type ReactNode } from "react";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";

export function I18nProvider({ children }: { children: ReactNode }) {
  const setLocale = useUiPreferencesStore((s) => s.setLocale);

  useEffect(() => {
    void window.codeWave.getUiPreferences().then((result) => {
      if (result.ok) {
        setLocale(result.locale);
      }
    });
  }, [setLocale]);

  return <>{children}</>;
}
