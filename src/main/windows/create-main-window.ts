import { BrowserWindow, app } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAC_TRAFFIC_LIGHTS_X,
  MAC_TRAFFIC_LIGHTS_Y,
} from "@shared/constants/macos-titlebar";
import type { UiPreferencesFileStore } from "@main/runtime/ui-preferences-file-store";

const here = fileURLToPath(new URL(".", import.meta.url));

export async function createMainWindow(
  uiPreferencesStore: UiPreferencesFileStore,
  disposeRuntimesOnClose: () => Promise<void>,
  isQuitting: () => boolean,
): Promise<BrowserWindow> {
  const prefs = await uiPreferencesStore.getPreferences();
  const preloadPath = resolvePreloadPath();
  const window = new BrowserWindow({
    width: prefs.windowBounds?.width ?? 1280,
    height: prefs.windowBounds?.height ?? 860,
    ...(prefs.windowBounds?.x !== undefined ? { x: prefs.windowBounds.x } : {}),
    ...(prefs.windowBounds?.y !== undefined ? { y: prefs.windowBounds.y } : {}),
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#0b1020",
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: {
            x: MAC_TRAFFIC_LIGHTS_X,
            y: MAC_TRAFFIC_LIGHTS_Y,
          },
        }
      : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const persistBounds = () => {
    const bounds = window.getBounds();
    void uiPreferencesStore.setPreferences({
      windowBounds: {
        width: bounds.width,
        height: bounds.height,
        x: bounds.x,
        y: bounds.y,
      },
    });
  };

  window.on("resize", persistBounds);
  window.on("move", persistBounds);

  let closeInProgress = false;
  window.on("close", (event) => {
    if (closeInProgress) {
      event.preventDefault();
      return;
    }
    // Let the quit flow close the window — dispose was already handled by before-quit.
    if (isQuitting()) {
      return;
    }
    // macOS keeps the app alive after its only window closes, so drain its runtimes first.
    event.preventDefault();
    closeInProgress = true;
    void disposeRuntimesOnClose().finally(() => {
      if (!window.isDestroyed()) {
        window.destroy();
      }
    });
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(join(app.getAppPath(), "dist/renderer/index.html"));
  }

  return window;
}

function resolvePreloadPath(): string {
  const candidates = [
    join(here, "../preload/index.mjs"),
    join(here, "../preload/index.js"),
  ];

  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}
