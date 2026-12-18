import { BrowserWindow, type IpcMain } from "electron";
import {
  IPC_CHANNELS,
  type ControlWebPreviewResult,
  type GetPreviewBrowserStatusResult,
  type GetWebPreviewDiagnosticsResult,
  type InstallPreviewMcpPresetResult,
  type NavigateWebPreviewResult,
  type OpenWebPreviewResult,
  type PreviewResult,
  type PreviewSource,
  type WebPreviewEvent,
} from "@shared/contracts/ipc";
import { nodeProcessRunner } from "@main/platform/process-runner";
import type { PreviewBrowserManager } from "@main/runtime/preview-browser-manager";
import type { CodewaveMcpStore } from "@main/runtime/codewave-mcp-store";

const CHROME_DEVTOOLS_SERVER = "chrome-devtools";
const PLAYWRIGHT_SERVER = "playwright";
const MCP_PRESETS = [
  CHROME_DEVTOOLS_SERVER,
  PLAYWRIGHT_SERVER,
] as const;
type McpPreset = (typeof MCP_PRESETS)[number];

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isPreviewSource = (value: unknown): value is PreviewSource => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const source = value as { kind?: unknown; url?: unknown; projectPath?: unknown; filePath?: unknown };
  if (source.kind === "web-url") return isNonEmptyString(source.url);
  if (source.kind === "local-html") {
    return isNonEmptyString(source.projectPath) && isNonEmptyString(source.filePath);
  }
  return false;
};

/** Shape guard for the discriminated IPC inputs that carry a previewId. */
const isPreviewInput = (
  value: unknown,
): value is Record<string, unknown> & { previewId: string } => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as { previewId?: unknown };
  return isNonEmptyString(input.previewId);
};

/** Shape guard for a finite-number rectangle used by set-bounds. */
const isBounds = (
  value: unknown,
): value is { x: number; y: number; width: number; height: number } => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const bounds = value as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
  return (
    isFiniteNumber(bounds.x) &&
    isFiniteNumber(bounds.y) &&
    isFiniteNumber(bounds.width) &&
    isFiniteNumber(bounds.height)
  );
};

/** Stdio server descriptor for a preview preset; `port` is the shared browser port. */
const previewPresetServer = (
  preset: McpPreset,
  port: number,
): { type: "stdio"; command: string; args: string[]; env?: Record<string, string> } => {
  switch (preset) {
    case "chrome-devtools":
      return {
        type: "stdio",
        command: "npx",
        args: [
          "-y",
          "chrome-devtools-mcp@latest",
          `--browser-url=http://127.0.0.1:${port}`,
          "--no-usage-statistics",
        ],
      };
    case "playwright":
      return {
        type: "stdio",
        command: "npx",
        args: ["-y", "@playwright/mcp@latest", `--cdp-endpoint=http://127.0.0.1:${port}`],
      };
  }
};

export function registerWebPreviewIpc({
  ipcMain,
  manager,
  codewaveMcpStore,
  getElectronCdpUrl,
  getActiveHandle,
  reloadPlugins,
  injectBrowserPaneContext,
}: {
  ipcMain: IpcMain;
  manager: PreviewBrowserManager;
  codewaveMcpStore: CodewaveMcpStore;
  getElectronCdpUrl: () => string | null;
  getActiveHandle: () => string | null;
  reloadPlugins: (handle: string) => Promise<unknown>;
  injectBrowserPaneContext?: (payload: { url: string }) => void;
}): void {
  const sendEventToAllWindows = (event: WebPreviewEvent): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      win.webContents.send(IPC_CHANNELS.webPreviewEvent, event);
    }
  };
  manager.onEvent(sendEventToAllWindows);

  /**
   * Re-writes the args of already-installed preview MCP presets when the
   * shared browser port changes (it is dynamic with --remote-debugging-port=0).
   * Best-effort: failures are logged, never propagated to the caller.
   */
  const refreshInstalledPresetArgs = async (): Promise<void> => {
    try {
      const status = manager.getStatus();
      if (status.state !== "running") return;
      const servers = await codewaveMcpStore.listServers();
      for (const preset of MCP_PRESETS) {
        if (!servers.some((server) => server.name === preset)) continue;
        await codewaveMcpStore.ensureServer(preset, previewPresetServer(preset, status.port));
      }
    } catch (error) {
      console.error("[ipc:webPreview] preset args refresh failed:", error);
    }
  };

  ipcMain.handle(
    IPC_CHANNELS.webPreviewOpen,
    async (event, input): Promise<OpenWebPreviewResult> => {
      if (!isPreviewSource(input)) return { ok: false, reason: "invalid-input" };
      const ownerWindow = BrowserWindow.fromWebContents(event.sender);
      if (!ownerWindow) return { ok: false, reason: "invalid-input" };
      const result = await manager.openPreview(input, ownerWindow);
      if (result.ok) void refreshInstalledPresetArgs();
      if (result.ok && input.kind === "web-url" && injectBrowserPaneContext) {
        try {
          injectBrowserPaneContext({ url: input.url });
        } catch (error) {
          console.warn("[ipc:webPreview] browser pane context inject failed:", error);
        }
      }
      return result;
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewNavigate,
    async (_event, input): Promise<NavigateWebPreviewResult> => {
      if (!isPreviewInput(input) || !isNonEmptyString(input.url)) {
        return { ok: false, reason: "invalid-input" };
      }
      const result = await manager.navigate(input.previewId, input.url);
      if (result.ok) void refreshInstalledPresetArgs();
      return result;
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewControl,
    async (_event, input): Promise<ControlWebPreviewResult> => {
      if (
        !isPreviewInput(input) ||
        (input.action !== "back" && input.action !== "forward" && input.action !== "reload")
      ) {
        return { ok: false, reason: "invalid-input" };
      }
      return await manager.control(input.previewId, input.action);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewSetBounds,
    async (event, input): Promise<PreviewResult<object>> => {
      if (!isPreviewInput(input) || !isBounds(input.bounds)) {
        return { ok: false, reason: "invalid-input" };
      }
      const ownerWindow = BrowserWindow.fromWebContents(event.sender);
      if (!ownerWindow) return { ok: false, reason: "invalid-input" };
      return await manager.setBounds(input.previewId, ownerWindow, input.bounds);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewSetActive,
    async (event, input): Promise<PreviewResult<object>> => {
      if (
        !isPreviewInput(input) ||
        typeof input.active !== "boolean" ||
        typeof input.elementPickerEnabled !== "boolean"
      ) {
        return { ok: false, reason: "invalid-input" };
      }
      const ownerWindow = BrowserWindow.fromWebContents(event.sender);
      if (!ownerWindow) return { ok: false, reason: "invalid-input" };
      return await manager.setActive(
        input.previewId,
        ownerWindow,
        input.active,
        input.elementPickerEnabled,
      );
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewSetFullscreen,
    async (event, input): Promise<PreviewResult<object>> => {
      if (!isPreviewInput(input) || typeof input.fullscreen !== "boolean") {
        return { ok: false, reason: "invalid-input" };
      }
      const ownerWindow = BrowserWindow.fromWebContents(event.sender);
      if (!ownerWindow) return { ok: false, reason: "invalid-input" };
      return await manager.setFullscreen(
        input.previewId,
        ownerWindow,
        input.fullscreen,
      );
    },
  );

  ipcMain.on(IPC_CHANNELS.webPreviewElementClick, (event, input) => {
    if (
      !isPreviewInput(input) ||
      !isFiniteNumber(input.x) ||
      !isFiniteNumber(input.y)
    ) {
      return;
    }
    try {
      manager.handleElementPick(event.sender.id, {
        previewId: input.previewId,
        x: input.x,
        y: input.y,
      });
    } catch (error) {
      console.error("[ipc:webPreview] element pick failed:", error);
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.webPreviewGetDiagnostics,
    async (_event, input): Promise<GetWebPreviewDiagnosticsResult> => {
      if (!isPreviewInput(input)) {
        return { ok: false, reason: "invalid-input" };
      }
      return await manager.getDiagnostics(input.previewId);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewFind,
    async (_event, input): Promise<PreviewResult<object>> => {
      if (!isPreviewInput(input) || typeof input.text !== "string") {
        return { ok: false, reason: "invalid-input" };
      }
      if (input.forward !== undefined && typeof input.forward !== "boolean") {
        return { ok: false, reason: "invalid-input" };
      }
      if (input.findNext !== undefined && typeof input.findNext !== "boolean") {
        return { ok: false, reason: "invalid-input" };
      }
      return await manager.findInPage(input.previewId, input.text, {
        forward: input.forward !== false,
        findNext: input.findNext === true,
      });
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewStopFind,
    async (_event, input): Promise<PreviewResult<object>> => {
      if (!isPreviewInput(input)) return { ok: false, reason: "invalid-input" };
      return await manager.stopFindInPage(input.previewId);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.webPreviewClose,
    async (_event, input): Promise<PreviewResult<object>> => {
      if (!isPreviewInput(input)) {
        return { ok: false, reason: "invalid-input" };
      }
      return await manager.close(input.previewId);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.previewBrowserGetStatus,
    async (): Promise<GetPreviewBrowserStatusResult> => {
      const uvxAvailable = await nodeProcessRunner
        .execFile("uvx", ["--version"], { timeout: 5_000 })
        .then(() => true)
        .catch(() => false);
      return {
        ok: true,
        status: manager.getStatus(),
        electronCdpUrl: getElectronCdpUrl(),
        uvxAvailable,
      };
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.previewInstallMcpPreset,
    async (_event, input): Promise<InstallPreviewMcpPresetResult> => {
      const presetInput = input as { preset?: unknown } | null | undefined;
      if (
        !presetInput ||
        typeof presetInput !== "object" ||
        Array.isArray(presetInput) ||
        !MCP_PRESETS.includes(presetInput.preset as McpPreset)
      ) {
        return { ok: false, reason: "invalid-input" };
      }
      const preset = presetInput.preset as McpPreset;
      const started = await manager.ensureStarted();
      if (!started.ok) {
        return { ok: false, reason: started.reason, ...(started.detail ? { detail: started.detail } : {}) };
      }
      try {
        await codewaveMcpStore.ensureServer(preset, previewPresetServer(preset, started.port));
      } catch (error) {
        return {
          ok: false,
          reason: "install-failed",
          detail: error instanceof Error ? error.message : String(error),
        };
      }
      const handle = getActiveHandle();
      if (handle) {
        try {
          await reloadPlugins(handle);
        } catch (error) {
          console.error("[ipc:webPreview] reloadPlugins failed:", error);
        }
      }
      return { ok: true, server: preset };
    },
  );
}
