import { useThemeStore } from "@renderer/state/theme-store";
import { useT } from "@renderer/i18n/useT";

export function ThemeToggleButton() {
  const t = useT();
  const theme = useThemeStore((s) => s.theme);
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={t("settings.theme.label")}
      title={t(theme === "dark" ? "settings.theme.options.light" : "settings.theme.options.dark")}
      onClick={() => useThemeStore.getState().setMode(theme === "dark" ? "light" : "dark")}
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
        <path fillRule="evenodd" d={theme === "dark"
          ? "M7 0h2v3H7zM7 13h2v3H7zM0 7h3v2H0zM13 7h3v2h-3zM2 2h2v2H2zM12 2h2v2h-2zM2 12h2v2H2zM12 12h2v2h-2zM6 4h4v1h1v1h1v4h-1v1h-1v1H6v-1H5v-1H4V6h1V5h1z"
          : "M6 1h4v2H8v5h2v2h5v2h-2v2h-3v1H6v-1H4v-2H2v-2H1V6h1V4h2V2h2z"} />
      </svg>
    </button>
  );
}
