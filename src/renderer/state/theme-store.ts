import { create } from "zustand";

export type ThemeMode = "light" | "dark" | "system";
export type Theme = "light" | "dark";

const MODE_STORAGE_KEY = "codewave-theme-mode";

function applyThemeToDom(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

function getSystemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function resolveTheme(mode: ThemeMode): Theme {
  return mode === "system" ? getSystemTheme() : mode;
}

function getInitialMode(): ThemeMode {
  const stored = localStorage.getItem(MODE_STORAGE_KEY);
  if (stored === "light" || stored === "dark" || stored === "system") return stored;
  return "system";
}

interface ThemeState {
  mode: ThemeMode;
  theme: Theme;
  setMode: (mode: ThemeMode) => void;
}

const initialMode = getInitialMode();
const initialTheme = resolveTheme(initialMode);
applyThemeToDom(initialTheme);

export const useThemeStore = create<ThemeState>((set) => ({
  mode: initialMode,
  theme: initialTheme,
  setMode: (mode) => {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
    const theme = resolveTheme(mode);
    applyThemeToDom(theme);
    set({ mode, theme });
  },
}));

if (typeof window.matchMedia === "function") {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", () => {
    if (useThemeStore.getState().mode !== "system") return;
    const theme = getSystemTheme();
    applyThemeToDom(theme);
    useThemeStore.setState({ theme });
  });
}
