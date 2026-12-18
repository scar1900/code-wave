// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// Dynamic imports: vi.resetModules() forces a fresh module load each test
// so the store re-reads localStorage on init.

function mockMatchMedia(initialPrefersDark: boolean) {
  let matches = initialPrefersDark;
  const listeners: Array<(event: MediaQueryListEvent) => void> = [];
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const mql = {
      get matches() {
        return query.includes("dark") ? matches : false;
      },
      media: query,
      addEventListener: (_: string, cb: (event: MediaQueryListEvent) => void) =>
        listeners.push(cb),
      removeEventListener: vi.fn(),
    };
    return mql as unknown as MediaQueryList;
  }) as unknown as typeof window.matchMedia;
  return {
    setPrefersDark: (value: boolean) => {
      matches = value;
    },
    trigger: () => {
      const event = { matches } as MediaQueryListEvent;
      listeners.forEach((cb) => cb(event));
    },
  };
}

describe("theme-store", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("defaults to system mode and resolves to system preference when localStorage is empty", async () => {
    mockMatchMedia(true);
    const { useThemeStore } = await import("./theme-store");
    expect(useThemeStore.getState().mode).toBe("system");
    expect(useThemeStore.getState().theme).toBe("dark");
  });

  it("setMode('light') persists mode and sets data-theme to light", async () => {
    mockMatchMedia(true);
    const { useThemeStore } = await import("./theme-store");
    useThemeStore.getState().setMode("light");
    expect(localStorage.getItem("codewave-theme-mode")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(useThemeStore.getState().theme).toBe("light");
    expect(useThemeStore.getState().mode).toBe("light");
  });

  it("setMode('dark') persists mode and sets data-theme to dark", async () => {
    mockMatchMedia(false);
    const { useThemeStore } = await import("./theme-store");
    useThemeStore.getState().setMode("dark");
    expect(localStorage.getItem("codewave-theme-mode")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(useThemeStore.getState().theme).toBe("dark");
  });

  it("restores a persisted explicit mode over system preference", async () => {
    localStorage.setItem("codewave-theme-mode", "light");
    mockMatchMedia(true); // system says dark, but explicit mode wins
    const { useThemeStore } = await import("./theme-store");
    expect(useThemeStore.getState().mode).toBe("light");
    expect(useThemeStore.getState().theme).toBe("light");
  });

  it("system mode follows OS preference change events", async () => {
    const { setPrefersDark, trigger } = mockMatchMedia(false);
    const { useThemeStore } = await import("./theme-store");
    // default mode is system, system says light
    expect(useThemeStore.getState().theme).toBe("light");
    // OS switches to dark
    setPrefersDark(true);
    trigger();
    expect(useThemeStore.getState().theme).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    // mode stays "system"
    expect(useThemeStore.getState().mode).toBe("system");
  });

  it("does not react to OS change events while mode is explicit", async () => {
    const { setPrefersDark, trigger } = mockMatchMedia(false);
    const { useThemeStore } = await import("./theme-store");
    useThemeStore.getState().setMode("light");
    setPrefersDark(true);
    trigger();
    expect(useThemeStore.getState().theme).toBe("light");
  });
});
