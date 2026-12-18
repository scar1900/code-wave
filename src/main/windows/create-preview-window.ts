import { BrowserWindow, app, screen } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

/**
 * Creates the fullscreen window that hosts a web preview. The renderer
 * identifies which preview to render from the `code-wave-preview-id` query
 * parameter; the window title mirrors the preview page's own title.
 */
export function createPreviewWindow(previewId: string): BrowserWindow {
  // Not a native (system-level) fullscreen space: the window is sized to the
  // screen's work area instead, so it looks fullscreen-sized but stays a
  // normal window - no macOS "exit fullscreen" dance, and the collapse button
  // (or closing the window) returns the preview to the sidebar.
  const workArea = screen.getPrimaryDisplay().workArea;
  const window = new BrowserWindow({
    show: true,
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    autoHideMenuBar: true,
    backgroundColor: "#0b1020",
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // The window title follows the preview page's title; empty titles keep the
  // default fallback instead of blanking the title bar.
  window.on("page-title-updated", (event, title) => {
    if (!title) return;
    event.preventDefault();
    window.setTitle(title);
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(
      `${process.env.ELECTRON_RENDERER_URL}/?code-wave-preview-id=${encodeURIComponent(previewId)}`,
    );
  } else {
    void window.loadFile(join(app.getAppPath(), "dist/renderer/index.html"), {
      query: { "code-wave-preview-id": previewId },
    });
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
