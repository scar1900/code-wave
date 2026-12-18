import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "@shared/contracts/ipc";
import type { WebPreviewEvent } from "@shared/contracts/ipc";
import type { PreviewBrowserManager } from "@main/runtime/preview-browser-manager";
import type { CodewaveMcpStore } from "@main/runtime/codewave-mcp-store";

const electronMocks = vi.hoisted(() => ({
  handle: vi.fn(),
  on: vi.fn(),
  getAllWindows: vi.fn((): FakeWindow[] => []),
  fromWebContents: vi.fn((): FakeWindow | null => null),
  send: vi.fn(),
}));

const execFileMock = vi.hoisted(() => vi.fn());

type FakeWindow = {
  isDestroyed: () => boolean;
  webContents: { send: (channel: string, payload: unknown) => void };
};

vi.mock("electron", () => ({
  ipcMain: { handle: electronMocks.handle, on: electronMocks.on },
  BrowserWindow: {
    getAllWindows: electronMocks.getAllWindows,
    fromWebContents: electronMocks.fromWebContents,
  },
}));

vi.mock("@main/platform/process-runner", () => ({
  nodeProcessRunner: { execFile: execFileMock },
}));

import { registerWebPreviewIpc } from "./register-web-preview-ipc";

type Handler = (event: { sender: { id: number } }, input?: unknown) => Promise<unknown>;
type IpcListener = (event: { sender: { id: number } }, input?: unknown) => void;

const CHANNELS = [
  IPC_CHANNELS.webPreviewOpen,
  IPC_CHANNELS.webPreviewNavigate,
  IPC_CHANNELS.webPreviewControl,
  IPC_CHANNELS.webPreviewSetBounds,
  IPC_CHANNELS.webPreviewSetActive,
  IPC_CHANNELS.webPreviewSetFullscreen,
  IPC_CHANNELS.webPreviewGetDiagnostics,
  IPC_CHANNELS.webPreviewClose,
  IPC_CHANNELS.webPreviewFind,
  IPC_CHANNELS.webPreviewStopFind,
  IPC_CHANNELS.previewBrowserGetStatus,
  IPC_CHANNELS.previewInstallMcpPreset,
] as const;

/** Channels retired when the native WebContentsView replaced the CDP screenshot flow. */
const RETIRED_CHANNELS = [
  "web-preview:capture",
  "web-preview:inspect-element",
  "web-preview:dispatch-pointer",
] as const;

function handlerFor(channel: string): Handler {
  const call = electronMocks.handle.mock.calls.find(([c]) => c === channel);
  if (!call) throw new Error(`No handler registered for ${channel}`);
  return call[1] as Handler;
}

function listenerFor(channel: string): IpcListener {
  const call = electronMocks.on.mock.calls.find(([c]) => c === channel);
  if (!call) throw new Error(`No listener registered for ${channel}`);
  return call[1] as IpcListener;
}

function createMocks() {
  const manager = {
    onEvent: vi.fn<(listener: (event: WebPreviewEvent) => void) => () => void>(() => () => {}),
    openPreview: vi.fn(),
    navigate: vi.fn(),
    control: vi.fn(),
    setBounds: vi.fn(),
    setActive: vi.fn(),
    setFullscreen: vi.fn(),
    handleElementPick: vi.fn(),
    getDiagnostics: vi.fn(),
    close: vi.fn(),
    findInPage: vi.fn(),
    stopFindInPage: vi.fn(),
    getStatus: vi.fn(),
    ensureStarted: vi.fn(),
    removeWindowMappings: vi.fn(),
    dispose: vi.fn(),
  };
  const codewaveMcpStore = {
    listServers: vi.fn().mockResolvedValue([]),
    ensureServer: vi.fn().mockResolvedValue(undefined),
  };
  const getActiveHandle = vi.fn(() => null as string | null);
  const getElectronCdpUrl = vi.fn((): string | null => null);
  const reloadPlugins = vi.fn().mockResolvedValue(undefined);
  const injectBrowserPaneContext = vi.fn();
  registerWebPreviewIpc({
    ipcMain: { handle: electronMocks.handle, on: electronMocks.on } as never,
    manager: manager as unknown as PreviewBrowserManager,
    codewaveMcpStore: codewaveMcpStore as unknown as CodewaveMcpStore,
    getElectronCdpUrl: getElectronCdpUrl as () => string | null,
    getActiveHandle: getActiveHandle as () => string | null,
    reloadPlugins: reloadPlugins as (handle: string) => Promise<unknown>,
    injectBrowserPaneContext: injectBrowserPaneContext as (payload: { url: string }) => void,
  });
  return {
    manager,
    codewaveMcpStore,
    getElectronCdpUrl,
    getActiveHandle,
    reloadPlugins,
    injectBrowserPaneContext,
  };
}

const event = { sender: { id: 42 } };
const ownerWin: FakeWindow = {
  isDestroyed: () => false,
  webContents: { send: electronMocks.send },
};

/** Minimal ok shape for openPreview mocks; the handler only inspects `result.ok`. */
const okOpenResult = {
  ok: true,
  preview: {
    previewId: "p1",
    url: "https://example.com/",
    title: "",
    canGoBack: false,
    canGoForward: false,
    loading: false,
  },
};

describe("registerWebPreviewIpc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
    electronMocks.fromWebContents.mockReturnValue(null);
    execFileMock.mockResolvedValue({ stdout: "uv 0.5.0", stderr: "" });
  });

  it("registers a handler for every web preview channel", () => {
    createMocks();
    for (const channel of CHANNELS) {
      expect(electronMocks.handle).toHaveBeenCalledWith(channel, expect.any(Function));
    }
  });

  it("registers only the element-click internal listener", () => {
    createMocks();
    expect(electronMocks.on).toHaveBeenCalledTimes(1);
    expect(electronMocks.on).toHaveBeenCalledWith(
      IPC_CHANNELS.webPreviewElementClick,
      expect.any(Function),
    );
  });

  it("does not register the retired capture/inspect/dispatch channels", () => {
    createMocks();
    for (const channel of RETIRED_CHANNELS) {
      expect(electronMocks.handle).not.toHaveBeenCalledWith(channel, expect.any(Function));
    }
  });

  it("forwards manager events to every window", async () => {
    const { manager } = createMocks();
    const listener = manager.onEvent.mock.calls[0]?.[0];
    if (!listener) throw new Error("no event listener registered");
    const win: FakeWindow = { isDestroyed: () => false, webContents: { send: electronMocks.send } };
    electronMocks.getAllWindows.mockReturnValue([win]);

    const payload: WebPreviewEvent = { type: "closed", previewId: "p1" };
    listener(payload);

    expect(electronMocks.send).toHaveBeenCalledWith(IPC_CHANNELS.webPreviewEvent, payload);
  });

  it("skips destroyed windows when forwarding events", async () => {
    const { manager } = createMocks();
    const listener = manager.onEvent.mock.calls[0]?.[0];
    if (!listener) throw new Error("no event listener registered");
    const destroyed: FakeWindow = { isDestroyed: () => true, webContents: { send: electronMocks.send } };
    const alive: FakeWindow = { isDestroyed: () => false, webContents: { send: electronMocks.send } };
    electronMocks.getAllWindows.mockReturnValue([destroyed, alive]);

    listener({ type: "closed", previewId: "p1" });

    expect(electronMocks.send).toHaveBeenCalledTimes(1);
    expect(electronMocks.send).toHaveBeenCalledWith(IPC_CHANNELS.webPreviewEvent, {
      type: "closed",
      previewId: "p1",
    });
  });

  it("openPreview rejects malformed input without touching the manager", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await expect(handler(event, null)).resolves.toEqual({ ok: false, reason: "invalid-input" });
    await expect(handler(event, { kind: "other" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    await expect(handler(event, { kind: "web-url", url: "" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.openPreview).not.toHaveBeenCalled();
  });

  it("openPreview forwards the source and the owner window", async () => {
    const { manager } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.openPreview.mockResolvedValue({ ok: false, reason: "preview-open-failed" });
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await handler(event, { kind: "web-url", url: "https://example.com/" });

    expect(manager.openPreview).toHaveBeenCalledWith(
      { kind: "web-url", url: "https://example.com/" },
      ownerWin,
    );
  });

  it("openPreview rejects when the sender has no owner window", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await expect(handler(event, { kind: "web-url", url: "https://example.com/" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.openPreview).not.toHaveBeenCalled();
  });

  it("injects browser pane context once after a successful web-url open", async () => {
    const { manager, injectBrowserPaneContext } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.openPreview.mockResolvedValue(okOpenResult);
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await handler(event, { kind: "web-url", url: "https://example.com/" });

    expect(injectBrowserPaneContext).toHaveBeenCalledTimes(1);
    expect(injectBrowserPaneContext).toHaveBeenCalledWith({ url: "https://example.com/" });
  });

  it("skips browser pane context injection when the open fails", async () => {
    const { manager, injectBrowserPaneContext } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.openPreview.mockResolvedValue({ ok: false, reason: "preview-open-failed" });
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await expect(
      handler(event, { kind: "web-url", url: "https://example.com/" }),
    ).resolves.toEqual({ ok: false, reason: "preview-open-failed" });
    expect(injectBrowserPaneContext).not.toHaveBeenCalled();
  });

  it("skips browser pane context injection for local-html previews", async () => {
    const { manager, injectBrowserPaneContext } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.openPreview.mockResolvedValue(okOpenResult);
    manager.getStatus.mockReturnValue({ state: "not-started" });
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await handler(event, {
      kind: "local-html",
      projectPath: "/tmp/project",
      filePath: "/tmp/project/index.html",
    });

    expect(manager.openPreview).toHaveBeenCalledTimes(1);
    expect(injectBrowserPaneContext).not.toHaveBeenCalled();
  });

  it("still resolves with the open result when the inject callback throws", async () => {
    const { manager, injectBrowserPaneContext } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.openPreview.mockResolvedValue(okOpenResult);
    manager.getStatus.mockReturnValue({ state: "not-started" });
    injectBrowserPaneContext.mockImplementation(() => {
      throw new Error("inject exploded");
    });
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await expect(
      handler(event, { kind: "web-url", url: "https://example.com/" }),
    ).resolves.toEqual(okOpenResult);
  });

  it("opens previews normally when no inject callback is provided", async () => {
    electronMocks.handle.mockClear();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    const manager = {
      onEvent: vi.fn<(listener: (event: WebPreviewEvent) => void) => () => void>(() => () => {}),
      openPreview: vi.fn().mockResolvedValue(okOpenResult),
      getStatus: vi.fn().mockReturnValue({ state: "not-started" }),
    };
    registerWebPreviewIpc({
      ipcMain: { handle: electronMocks.handle, on: electronMocks.on } as never,
      manager: manager as unknown as PreviewBrowserManager,
      codewaveMcpStore: {
        listServers: vi.fn().mockResolvedValue([]),
        ensureServer: vi.fn().mockResolvedValue(undefined),
      } as unknown as CodewaveMcpStore,
      getElectronCdpUrl: () => null,
      getActiveHandle: () => null,
      reloadPlugins: async () => undefined,
    });
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await expect(
      handler(event, { kind: "web-url", url: "https://example.com/" }),
    ).resolves.toEqual(okOpenResult);
  });

  it("navigate validates its input shape", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewNavigate);

    await expect(handler(event, { previewId: "", url: "https://x.example/" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    await expect(handler(event, { previewId: "p1" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.navigate).not.toHaveBeenCalled();
  });

  it("control rejects an unknown action", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewControl);

    await expect(handler(event, { previewId: "p1", action: "jump" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.control).not.toHaveBeenCalled();
  });

  it("setBounds rejects malformed bounds input", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetBounds);

    await expect(handler(event, { previewId: "p1" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    await expect(
      handler(event, {
        previewId: "p1",
        bounds: { x: 1, y: 2, width: Number.NaN, height: 4 },
      }),
    ).resolves.toEqual({ ok: false, reason: "invalid-input" });
    expect(manager.setBounds).not.toHaveBeenCalled();
  });

  it("setBounds forwards the bounds and the owner window", async () => {
    const { manager } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.setBounds.mockResolvedValue({ ok: true });
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetBounds);

    await handler(event, { previewId: "p1", bounds: { x: 0, y: 0, width: 640, height: 400 } });

    expect(manager.setBounds).toHaveBeenCalledWith("p1", ownerWin, {
      x: 0,
      y: 0,
      width: 640,
      height: 400,
    });
  });

  it("find rejects a missing query and forwards a valid one", async () => {
    const { manager } = createMocks();
    manager.findInPage.mockResolvedValue({ ok: true });
    const handler = handlerFor(IPC_CHANNELS.webPreviewFind);

    await expect(handler(event, { previewId: "p1" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    await expect(handler(event, { previewId: "p1", text: "code", forward: "no" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.findInPage).not.toHaveBeenCalled();

    await handler(event, { previewId: "p1", text: "code", findNext: true, forward: false });
    expect(manager.findInPage).toHaveBeenCalledWith("p1", "code", {
      forward: false,
      findNext: true,
    });
  });

  it("stopFind rejects a missing preview id and forwards a valid one", async () => {
    const { manager } = createMocks();
    manager.stopFindInPage.mockResolvedValue({ ok: true });
    const handler = handlerFor(IPC_CHANNELS.webPreviewStopFind);

    await expect(handler(event, {})).resolves.toEqual({ ok: false, reason: "invalid-input" });
    await handler(event, { previewId: "p1" });
    expect(manager.stopFindInPage).toHaveBeenCalledWith("p1");
  });

  it("setBounds rejects when the sender has no owner window", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetBounds);

    await expect(
      handler(event, { previewId: "p1", bounds: { x: 0, y: 0, width: 1, height: 1 } }),
    ).resolves.toEqual({ ok: false, reason: "invalid-input" });
    expect(manager.setBounds).not.toHaveBeenCalled();
  });

  it("setActive rejects non-boolean state", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetActive);

    await expect(
      handler(event, { previewId: "p1", active: "yes", elementPickerEnabled: false }),
    ).resolves.toEqual({ ok: false, reason: "invalid-input" });
    await expect(handler(event, { previewId: "p1", active: true })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.setActive).not.toHaveBeenCalled();
  });

  it("setActive forwards the active state and the owner window", async () => {
    const { manager } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.setActive.mockResolvedValue({ ok: true });
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetActive);

    await handler(event, { previewId: "p1", active: true, elementPickerEnabled: true });

    expect(manager.setActive).toHaveBeenCalledWith("p1", ownerWin, true, true);
  });

  it("setFullscreen rejects missing or non-boolean fullscreen", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetFullscreen);

    await expect(handler(event, { previewId: "p1" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    await expect(handler(event, { previewId: "", fullscreen: true })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    await expect(handler(event, { fullscreen: true })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    await expect(handler(event, { previewId: "p1", fullscreen: "yes" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.setFullscreen).not.toHaveBeenCalled();
  });

  it("setFullscreen rejects when the sender has no owner window", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetFullscreen);

    await expect(handler(event, { previewId: "p1", fullscreen: true })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.setFullscreen).not.toHaveBeenCalled();
  });

  it("setFullscreen forwards the fullscreen state and the owner window", async () => {
    const { manager } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.setFullscreen.mockResolvedValue({ ok: true });
    const handler = handlerFor(IPC_CHANNELS.webPreviewSetFullscreen);

    await handler(event, { previewId: "p1", fullscreen: true });
    await handler(event, { previewId: "p2", fullscreen: false });

    expect(manager.setFullscreen).toHaveBeenCalledWith("p1", ownerWin, true);
    expect(manager.setFullscreen).toHaveBeenCalledWith("p2", ownerWin, false);
  });

  it("element-click forwards the click to handleElementPick", async () => {
    const { manager } = createMocks();
    manager.handleElementPick.mockResolvedValue(undefined);
    const listener = listenerFor(IPC_CHANNELS.webPreviewElementClick);

    listener(event, { previewId: "p1", x: 10, y: 20 });

    expect(manager.handleElementPick).toHaveBeenCalledWith(42, { previewId: "p1", x: 10, y: 20 });
  });

  it("element-click ignores malformed payloads", async () => {
    const { manager } = createMocks();
    const listener = listenerFor(IPC_CHANNELS.webPreviewElementClick);

    listener(event, { x: 10, y: 20 });
    listener(event, { previewId: "p1", x: Number.NaN, y: 20 });
    listener(event, null);

    expect(manager.handleElementPick).not.toHaveBeenCalled();
  });

  it("returns the browser status wrapped in a result", async () => {
    const { manager, getElectronCdpUrl } = createMocks();
    manager.getStatus.mockReturnValue({ state: "running", port: 9222 });
    getElectronCdpUrl.mockReturnValue("http://127.0.0.1:9333");
    execFileMock.mockResolvedValue({ stdout: "uv 0.5.0", stderr: "" });
    const handler = handlerFor(IPC_CHANNELS.previewBrowserGetStatus);

    await expect(handler(event, undefined)).resolves.toEqual({
      ok: true,
      status: { state: "running", port: 9222 },
      electronCdpUrl: "http://127.0.0.1:9333",
      uvxAvailable: true,
    });
    expect(execFileMock).toHaveBeenCalledWith("uvx", ["--version"], { timeout: 5_000 });
  });

  it("reports uvxAvailable false when the uvx probe fails", async () => {
    const { manager } = createMocks();
    manager.getStatus.mockReturnValue({ state: "not-started" });
    execFileMock.mockRejectedValue(new Error("spawn uvx ENOENT"));
    const handler = handlerFor(IPC_CHANNELS.previewBrowserGetStatus);

    await expect(handler(event, undefined)).resolves.toEqual({
      ok: true,
      status: { state: "not-started" },
      electronCdpUrl: null,
      uvxAvailable: false,
    });
  });

  it("reports a null electron CDP URL when the debugging port is off", async () => {
    const { manager } = createMocks();
    manager.getStatus.mockReturnValue({ state: "not-started" });
    const handler = handlerFor(IPC_CHANNELS.previewBrowserGetStatus);

    await expect(handler(event, undefined)).resolves.toEqual({
      ok: true,
      status: { state: "not-started" },
      electronCdpUrl: null,
      uvxAvailable: true,
    });
  });

  it("installs the chrome-devtools preset and reloads plugins for the active handle", async () => {
    const { manager, codewaveMcpStore, getActiveHandle, reloadPlugins } = createMocks();
    manager.ensureStarted.mockResolvedValue({ ok: true, port: 9333 });
    getActiveHandle.mockReturnValue("handle-1");
    const handler = handlerFor(IPC_CHANNELS.previewInstallMcpPreset);

    const result = await handler(event, { preset: "chrome-devtools" });

    expect(result).toEqual({ ok: true, server: "chrome-devtools" });
    expect(codewaveMcpStore.ensureServer).toHaveBeenCalledWith("chrome-devtools", {
      type: "stdio",
      command: "npx",
      args: [
        "-y",
        "chrome-devtools-mcp@latest",
        "--browser-url=http://127.0.0.1:9333",
        "--no-usage-statistics",
      ],
    });
    expect(reloadPlugins).toHaveBeenCalledWith("handle-1");
  });

  it("installs the playwright preset with the cdp endpoint arg", async () => {
    const { manager, codewaveMcpStore } = createMocks();
    manager.ensureStarted.mockResolvedValue({ ok: true, port: 9333 });
    const handler = handlerFor(IPC_CHANNELS.previewInstallMcpPreset);

    const result = await handler(event, { preset: "playwright" });

    expect(result).toEqual({ ok: true, server: "playwright" });
    expect(codewaveMcpStore.ensureServer).toHaveBeenCalledWith("playwright", {
      type: "stdio",
      command: "npx",
      args: ["-y", "@playwright/mcp@latest", "--cdp-endpoint=http://127.0.0.1:9333"],
    });
  });

  it("short-circuits when ensureStarted fails during preset install", async () => {
    const { manager, codewaveMcpStore, reloadPlugins } = createMocks();
    manager.ensureStarted.mockResolvedValue({ ok: false, reason: "browser-unavailable" });
    const handler = handlerFor(IPC_CHANNELS.previewInstallMcpPreset);

    const result = await handler(event, { preset: "playwright" });

    expect(result).toEqual({ ok: false, reason: "browser-unavailable" });
    expect(codewaveMcpStore.ensureServer).not.toHaveBeenCalled();
    expect(reloadPlugins).not.toHaveBeenCalled();
  });

  it("does not reload plugins when no runtime is active", async () => {
    const { manager, reloadPlugins } = createMocks();
    manager.ensureStarted.mockResolvedValue({ ok: true, port: 9333 });
    const handler = handlerFor(IPC_CHANNELS.previewInstallMcpPreset);

    await handler(event, { preset: "chrome-devtools" });

    expect(reloadPlugins).not.toHaveBeenCalled();
  });

  it("returns install-failed when ensureServer throws", async () => {
    const { manager, codewaveMcpStore } = createMocks();
    manager.ensureStarted.mockResolvedValue({ ok: true, port: 9333 });
    codewaveMcpStore.ensureServer.mockRejectedValue(new Error("disk full"));
    const handler = handlerFor(IPC_CHANNELS.previewInstallMcpPreset);

    const result = await handler(event, { preset: "chrome-devtools" });

    expect(result).toEqual({
      ok: false,
      reason: "install-failed",
      detail: "disk full",
    });
  });

  it("rejects an unknown preset", async () => {
    const { manager } = createMocks();
    const handler = handlerFor(IPC_CHANNELS.previewInstallMcpPreset);

    await expect(handler(event, { preset: "vscode" })).resolves.toEqual({
      ok: false,
      reason: "invalid-input",
    });
    expect(manager.ensureStarted).not.toHaveBeenCalled();
  });

  it("re-writes installed preset args after a successful openPreview", async () => {
    const { manager, codewaveMcpStore } = createMocks();
    electronMocks.fromWebContents.mockReturnValue(ownerWin);
    manager.openPreview.mockResolvedValue({
      ok: true,
      preview: {
        previewId: "p1",
        url: "https://example.com/",
        title: "",
        canGoBack: false,
        canGoForward: false,
        loading: false,
      },
    });
    manager.getStatus.mockReturnValue({ state: "running", port: 9444 });
    codewaveMcpStore.listServers.mockResolvedValue([
      { name: "chrome-devtools", enabled: true, type: "stdio", command: "npx" },
      { name: "playwright", enabled: true, type: "stdio", command: "npx" },
    ]);
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    const result = (await handler(event, { kind: "web-url", url: "https://example.com/" })) as {
      ok: boolean;
    };
    expect(result.ok).toBe(true);
    await vi.waitFor(() => {
      expect(codewaveMcpStore.ensureServer).toHaveBeenCalledWith(
        "chrome-devtools",
        expect.objectContaining({
          args: ["-y", "chrome-devtools-mcp@latest", "--browser-url=http://127.0.0.1:9444", "--no-usage-statistics"],
        }),
      );
    });
    expect(codewaveMcpStore.ensureServer).toHaveBeenCalledWith(
      "playwright",
      expect.objectContaining({
        args: ["-y", "@playwright/mcp@latest", "--cdp-endpoint=http://127.0.0.1:9444"],
      }),
    );
  });

  it("does not rewrite preset args when the browser is not running", async () => {
    const { manager, codewaveMcpStore } = createMocks();
    manager.openPreview.mockResolvedValue({ ok: false, reason: "preview-open-failed" });
    manager.getStatus.mockReturnValue({ state: "not-started" });
    codewaveMcpStore.listServers.mockResolvedValue([
      { name: "chrome-devtools", enabled: true, type: "stdio", command: "npx" },
    ]);
    const handler = handlerFor(IPC_CHANNELS.webPreviewOpen);

    await handler(event, { kind: "web-url", url: "https://example.com/" });

    expect(codewaveMcpStore.ensureServer).not.toHaveBeenCalled();
  });
});
