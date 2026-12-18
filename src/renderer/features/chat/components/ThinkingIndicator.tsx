import { useT } from "@renderer/i18n/useT";
import { PixelDots } from "./PixelDots";

export function ThinkingIndicator() {
  const t = useT();
  return (
    <div className="thinking-indicator" aria-live="polite" aria-label={t("chat.thinking.indicator")}>
      <PixelDots />
      <span className="pixel-status-label">{t("chat.thinking.indicator")}</span>
    </div>
  );
}