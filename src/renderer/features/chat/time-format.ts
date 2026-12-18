import type { Locale } from "@shared/types/locale";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useT } from "@renderer/i18n/useT";

export type DurationParts =
  | { unit: "under" }
  | { unit: "seconds"; seconds: number }
  | { unit: "minutes"; minutes: number; seconds: number }
  | { unit: "hours"; hours: number; minutes: number };

/** 把毫秒时长切分为展示用的档位：不到 1 秒 / 秒 / 分+秒 / 时+分。 */
export function splitDuration(ms: number): DurationParts {
  const s = Math.round(ms / 1000);
  if (s < 1) return { unit: "under" };
  if (s < 60) return { unit: "seconds", seconds: s };
  const m = Math.floor(s / 60);
  if (m < 60) return { unit: "minutes", minutes: m, seconds: s % 60 };
  return { unit: "hours", hours: Math.floor(m / 60), minutes: m % 60 };
}

/** 同一天只显示时分；跨天追加月日。 */
export function formatTimestamp(epochMs: number, locale: Locale, now = Date.now()): string {
  const d = new Date(epochMs);
  const n = new Date(now);
  const sameDay =
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate();
  return new Intl.DateTimeFormat(
    locale,
    sameDay
      ? { hour: "2-digit", minute: "2-digit" }
      : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  ).format(d);
}

/** 随 UI 语言联动的时间格式化 hook。 */
export function useLocaleTime() {
  const locale = useUiPreferencesStore((s) => s.locale);
  const t = useT();
  return {
    formatDuration(ms: number): string {
      const parts = splitDuration(ms);
      switch (parts.unit) {
        case "under":
          return t("chat.duration.under");
        case "seconds":
          return t("chat.duration.seconds", { seconds: parts.seconds });
        case "minutes":
          return t("chat.duration.minutes", { minutes: parts.minutes, seconds: parts.seconds });
        case "hours":
          return t("chat.duration.hours", { hours: parts.hours, minutes: parts.minutes });
      }
    },
    formatTime(epochMs: number, now?: number): string {
      return formatTimestamp(epochMs, locale, now ?? Date.now());
    },
  };
}
