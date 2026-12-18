import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebContentsView } from "electron";
import type { BrowserWindow, WebContents, WebPreferences } from "electron";
import {
  IPC_CHANNELS,
  type ControlWebPreviewResult,
  type GetWebPreviewDiagnosticsResult,
  type NavigateWebPreviewResult,
  type OpenWebPreviewResult,
  type PreviewBrowserStatus,
  type PreviewConsoleEntry,
  type PreviewElementDescription,
  type PreviewNetworkFailure,
  type PreviewResult,
  type PreviewSnapshot,
  type PreviewSource,
  type WebPreviewEvent,
} from "@shared/contracts/ipc";
import { CdpClient, type CdpSocketFactory } from "./cdp-client";

const here = fileURLToPath(new URL(".", import.meta.url));
/** Default port for Electron's remote-debugging endpoint (browser-use pipe). */
export const ELECTRON_REMOTE_DEBUGGING_PORT_DEFAULT = 9333;

const DEVTOOLS_BANNER_TIMEOUT_MS = 10_000;
const LOAD_EVENT_TIMEOUT_MS = 15_000;
const CHROME_KILL_GRACE_MS = 2_000;
const DIAGNOSTICS_CAP = 100;
const REQUEST_TRACKER_CAP = 5_000;
/** Chromium `ERR_ABORTED`: the navigation was superseded/cancelled, not a real failure. */
const ERR_ABORTED = -3;

export type PreviewBrowserManagerOptions = {
  userDataDir: string;
  chromeBinaryPath?: string;
  /** Test injection: replaces `node:child_process` spawn. */
  spawnFn?: typeof spawn;
  /** Test injection: replaces the real `ws` WebSocket used by CdpClient. */
  cdpFactory?: CdpSocketFactory;
  /**
   * Test injection: full control over Chrome binary resolution. Defaults to
   * `chromeBinaryPath` followed by the standard macOS install locations.
   */
  resolveChromeBinary?: () => string | null;
  /**
   * Test injection: replaces the Electron `WebContentsView` constructor used
   * for ordinary previews. Defaults to `new WebContentsView({ webPreferences })`.
   */
  webContentsViewFactory?: (webPreferences: WebPreferences) => WebContentsView;
  /**
   * Creates the popup window that hosts a preview in fullscreen mode. Injected
   * by the app shell; when omitted, `setFullscreen` reports
   * `fullscreen-failed` instead of constructing a window directly.
   */
  previewWindowFactory?: (previewId: string) => BrowserWindow;
};

type PreviewRecord = {
  previewId: string;
  source: PreviewSource;
  url: string;
  /** The sidebar window the preview was opened in and returns to on collapse. */
  ownerWindow: BrowserWindow;
  view: WebContentsView;
  /** Popup window hosting the view while fullscreen; absent while docked. */
  fullscreenWindow?: BrowserWindow;
  /** Unsubscribes the popup's `closed` listener; set while fullscreen. */
  offFullscreenClosed?: () => void;
  cleanup?: () => void;
};

/** Per-owner-window `closed`/`destroyed` listener bookkeeping. */
type WindowBinding = {
  /** Number of previews still owned by the window. */
  count: number;
  off: () => void;
};

type SessionDiagnostics = {
  consoleEntries: PreviewConsoleEntry[];
  networkFailures: PreviewNetworkFailure[];
};

type InspectElementPayload = {
  found: boolean;
  pageUrl?: string;
  tagName?: string;
  text?: string;
  id?: string;
  className?: string;
  role?: string | null;
  name?: string | null;
  ariaLabel?: string | null;
  href?: string | null;
  src?: string | null;
  selector?: string;
};

type LoadingFailedParams = { requestId?: string; errorText?: string };
type RequestWillBeSentParams = {
  requestId?: string;
  request?: { method?: string; url?: string };
};
type ResponseReceivedParams = {
  requestId?: string;
  response?: { url?: string; status?: number };
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const defaultWebContentsViewFactory = (webPreferences: WebPreferences): WebContentsView =>
  new WebContentsView({ webPreferences });

/**
 * Manages the right-rail HTML/Web previews. Ordinary previews are native
 * `WebContentsView`s embedded into their owner window and driven directly
 * through the webContents. A preview can migrate — without reloading — into a
 * dedicated popup window (`setFullscreen`); the same view instance moves
 * between the owner window's content view and the popup's. A shared headless
 * Chrome instance over the Chrome DevTools Protocol is only started on demand
 * for MCP presets (`ensureStarted`/`getStatus`); previews never use it.
 */
export class PreviewBrowserManager {
  private readonly options: PreviewBrowserManagerOptions;
  private browserState: "not-started" | "starting" | "running" | "unavailable" =
    "not-started";
  private unavailableReason: string | null = null;
  private unavailableDetail: string | null = null;
  private port: number | null = null;
  private chromeProcess: ChildProcess | null = null;
  private cdp: CdpClient | null = null;
  private startPromise: Promise<PreviewResult<{ port: number }>> | null = null;
  private readonly previewRecords = new Map<string, PreviewRecord>();
  private readonly windowBindings = new Map<number, WindowBinding>();
  private readonly diagnostics = new Map<string, SessionDiagnostics>();
  private readonly requestTrackers = new Map<string, { method: string; url: string }>();
  private readonly eventListeners = new Set<(event: WebPreviewEvent) => void>();

  constructor(options: PreviewBrowserManagerOptions) {
    this.options = options;
  }

  /**
   * Ensures the shared Chrome instance (MCP presets only) is running and the
   * browser-level CDP connection is established. Concurrent callers share a
   * single launch.
   */
  async ensureStarted(): Promise<PreviewResult<{ port: number }>> {
    if (this.browserState === "running" && this.port !== null) {
      return { ok: true, port: this.port };
    }
    if (this.startPromise) return await this.startPromise;
    this.startPromise = this.startBrowser();
    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  /** Current browser status for `preview-browser:get-status`. */
  getStatus(): PreviewBrowserStatus {
    if (this.browserState === "running" && this.port !== null) {
      return { state: "running", port: this.port };
    }
    if (this.browserState === "unavailable") {
      return {
        state: "unavailable",
        reason: this.unavailableReason ?? "browser-unavailable",
        ...(this.unavailableDetail ? { detail: this.unavailableDetail } : {}),
      };
    }
    return { state: "not-started" };
  }

  /**
   * Opens a preview: creates a hidden `WebContentsView` inside the owner
   * window, loads the source and returns the initial snapshot. The shared
   * headless Chrome instance is NOT involved.
   */
  async openPreview(
    source: PreviewSource,
    ownerWindow: BrowserWindow,
  ): Promise<OpenWebPreviewResult> {
    let url: string;
    if (source.kind === "web-url") {
      const validated = this.validateWebUrl(source.url);
      if (!validated.ok) return validated;
      url = validated.url;
    } else {
      const resolved = this.resolveLocalHtmlPath(source);
      if (!resolved.ok) return resolved;
      url = resolved.url;
    }

    const previewId = randomUUID();
    const view = this.createWebContentsView(previewId);
    view.setVisible(false);
    view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    try {
      ownerWindow.contentView.addChildView(view);
    } catch (error) {
      this.destroyView(view, ownerWindow);
      return {
        ok: false,
        reason: "preview-open-failed",
        detail: errorMessage(error),
      };
    }

    const record: PreviewRecord = { previewId, source, url, ownerWindow, view };
    this.previewRecords.set(previewId, record);
    this.diagnostics.set(previewId, { consoleEntries: [], networkFailures: [] });
    this.attachWindowListeners(ownerWindow);
    this.attachWebContentsListeners(record);

    try {
      const loadEvent = this.waitForLoadEvent(view.webContents, LOAD_EVENT_TIMEOUT_MS);
      void view.webContents.loadURL(url).catch(() => {});
      // A missing load event is not fatal: the snapshot reflects the current state.
      await loadEvent.catch(() => {});
    } catch (error) {
      this.teardownRecord(record);
      this.destroyView(view, ownerWindow);
      return {
        ok: false,
        reason: "navigation-failed",
        detail: errorMessage(error),
      };
    }

    return { ok: true, preview: this.buildSnapshot(record) };
  }

  /** Navigates a preview to a new http(s) URL. */
  async navigate(
    previewId: string,
    url: string,
  ): Promise<NavigateWebPreviewResult> {
    const record = this.requirePreview(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    const validated = this.validateWebUrl(url);
    if (!validated.ok) return validated;
    try {
      const loadEvent = this.waitForLoadEvent(record.view.webContents, LOAD_EVENT_TIMEOUT_MS);
      void record.view.webContents.loadURL(url).catch(() => {});
      await loadEvent.catch(() => {});
      record.url = url;
      return { ok: true, preview: this.snapshotAndNotify(record) };
    } catch (error) {
      return {
        ok: false,
        reason: "navigation-failed",
        detail: errorMessage(error),
      };
    }
  }

  /** Back / forward / reload for a preview. */
  async control(
    previewId: string,
    action: "back" | "forward" | "reload",
  ): Promise<ControlWebPreviewResult> {
    const record = this.requirePreview(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    try {
      const history = record.view.webContents.navigationHistory;
      if (action === "reload") {
        record.view.webContents.reload();
      } else if (action === "back") {
        if (!history.canGoBack()) {
          return { ok: false, reason: "navigation-failed", detail: "No back history entry" };
        }
        history.goBack();
      } else {
        if (!history.canGoForward()) {
          return { ok: false, reason: "navigation-failed", detail: "No forward history entry" };
        }
        history.goForward();
      }
      return { ok: true, preview: this.snapshotAndNotify(record) };
    } catch (error) {
      return {
        ok: false,
        reason: "navigation-failed",
        detail: errorMessage(error),
      };
    }
  }

  /** Resizes/repositions a preview inside its current host window. */
  async setBounds(
    previewId: string,
    callerWindow: BrowserWindow,
    bounds: { x: number; y: number; width: number; height: number },
  ): Promise<PreviewResult<object>> {
    const record = this.requirePreview(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    if (!this.isCurrentHost(record, callerWindow)) {
      return { ok: false, reason: "invalid-input", detail: "owner window mismatch" };
    }
    const rounded = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    };
    if (rounded.width <= 0 || rounded.height <= 0) {
      record.view.setVisible(false);
    } else {
      record.view.setBounds(rounded);
    }
    return { ok: true };
  }

  /** Shows/hides a preview and syncs the element picker state. */
  async setActive(
    previewId: string,
    callerWindow: BrowserWindow,
    active: boolean,
    elementPickerEnabled: boolean,
  ): Promise<PreviewResult<object>> {
    const record = this.requirePreview(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    if (!this.isCurrentHost(record, callerWindow)) {
      return { ok: false, reason: "invalid-input", detail: "owner window mismatch" };
    }
    record.view.setVisible(active);
    try {
      record.view.webContents.send(IPC_CHANNELS.webPreviewSetPicker, {
        enabled: active && elementPickerEnabled,
      });
    } catch (error) {
      console.warn("[preview-browser-manager] set-picker send failed:", error);
    }
    return { ok: true };
  }

  /** Searches the preview page. An empty query clears the current highlights. */
  async findInPage(
    previewId: string,
    text: string,
    options: { forward?: boolean; findNext?: boolean } = {},
  ): Promise<PreviewResult<object>> {
    const record = this.requirePreview(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    const wc = record.view.webContents;
    if (wc.isDestroyed()) return { ok: false, reason: "preview-not-found" };
    const query = text.trim();
    if (!query) {
      wc.stopFindInPage("clearSelection");
      return { ok: true };
    }
    wc.findInPage(query, {
      forward: options.forward !== false,
      findNext: options.findNext === true,
    });
    return { ok: true };
  }

  /** Clears find highlights in the preview page. */
  async stopFindInPage(previewId: string): Promise<PreviewResult<object>> {
    const record = this.requirePreview(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    const wc = record.view.webContents;
    if (wc.isDestroyed()) return { ok: false, reason: "preview-not-found" };
    wc.stopFindInPage("clearSelection");
    return { ok: true };
  }

  /**
   * Migrates a preview between its owner (sidebar) window and a dedicated
   * fullscreen popup window. The same `WebContentsView` instance is moved —
   * the page is never reloaded. While fullscreen, `setBounds`/`setActive`
   * calls must come from the popup window.
   */
  async setFullscreen(
    previewId: string,
    callerWindow: BrowserWindow,
    fullscreen: boolean,
  ): Promise<PreviewResult<object>> {
    const record = this.requirePreview(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };

    if (fullscreen) {
      if (record.ownerWindow.id !== callerWindow.id) {
        return { ok: false, reason: "invalid-input", detail: "owner window mismatch" };
      }
      if (record.fullscreenWindow) return { ok: true };
      return await this.expandToFullscreen(record);
    }

    if (
      record.ownerWindow.id !== callerWindow.id &&
      record.fullscreenWindow?.id !== callerWindow.id
    ) {
      return { ok: false, reason: "invalid-input", detail: "owner window mismatch" };
    }
    if (!record.fullscreenWindow) return { ok: true };
    this.collapseFromFullscreen(record);
    return { ok: true };
  }

  /**
   * Handles a picker click reported by the preview preload. Only accepts the
   * message when the sender is the preview's own webContents; failures are
   * logged and never propagated.
   */
  handleElementPick(
    webContentsId: number,
    input: { previewId: string; x: number; y: number },
  ): void {
    const record = this.previewRecords.get(input.previewId);
    if (!record || record.view.webContents.id !== webContentsId) {
      console.warn(
        "[preview-browser-manager] element pick ignored: sender is not the preview's webContents",
      );
      return;
    }
    const wc = record.view.webContents;
    if (wc.isDestroyed()) return;
    void wc
      .executeJavaScript(INSPECT_ELEMENT_IIFE(input.x, input.y), true)
      .then((value: unknown) => {
        const payload = value as InspectElementPayload | undefined;
        if (!payload || payload.found !== true) {
          console.warn("[preview-browser-manager] element pick found no element");
          return;
        }
        this.emitEvent({
          type: "element-picked",
          previewId: record.previewId,
          description: this.buildElementDescription(payload),
        });
      })
      .catch((error: unknown) => {
        console.error("[preview-browser-manager] element pick failed:", error);
      });
  }

  /** Returns the per-preview diagnostics ring buffers. */
  async getDiagnostics(
    previewId: string,
  ): Promise<GetWebPreviewDiagnosticsResult> {
    const record = this.previewRecords.get(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    const cached = this.diagnostics.get(previewId);
    return {
      ok: true,
      consoleEntries: [...(cached?.consoleEntries ?? [])],
      networkFailures: [...(cached?.networkFailures ?? [])],
    };
  }

  /** Closes a preview: hides it, detaches the view and broadcasts `closed`. */
  async close(previewId: string): Promise<PreviewResult<object>> {
    const record = this.previewRecords.get(previewId);
    if (!record) return { ok: false, reason: "preview-not-found" };
    // Fold the view back and destroy the popup before tearing the record down.
    this.collapseFromFullscreen(record, { emit: false });
    this.teardownRecord(record);
    this.destroyView(record.view, record.ownerWindow);
    this.emitEvent({ type: "closed", previewId });
    return { ok: true };
  }

  /** Closes every preview owned by the given window. */
  async removeWindowMappings(windowId: number): Promise<void> {
    const ids = [...this.previewRecords.values()]
      .filter((record) => record.ownerWindow.id === windowId)
      .map((record) => record.previewId);
    await Promise.allSettled(ids.map((id) => this.close(id)));
  }

  /** Subscribes to preview lifecycle/diagnostic events. */
  onEvent(listener: (event: WebPreviewEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  /**
   * Closes every preview, unbinds window listeners, closes the CDP connection
   * and stops the shared Chrome process (SIGTERM, then SIGKILL after the grace
   * period).
   */
  async dispose(): Promise<void> {
    const cdp = this.cdp;
    this.cdp = null;
    if (cdp) cdp.close();
    for (const record of [...this.previewRecords.values()]) {
      this.collapseFromFullscreen(record, { emit: false });
      record.cleanup?.();
      record.cleanup = undefined;
      this.destroyView(record.view, record.ownerWindow);
    }
    this.previewRecords.clear();
    this.diagnostics.clear();
    this.requestTrackers.clear();
    for (const binding of this.windowBindings.values()) binding.off();
    this.windowBindings.clear();
    this.port = null;
    this.browserState = "not-started";
    await this.killChrome();
    this.chromeProcess = null;
  }

  // ---------------------------------------------------------------------------
  // Launch (MCP presets only)
  // ---------------------------------------------------------------------------

  private defaultResolveChromeBinary(): string | null {
    const candidates = [
      this.options.chromeBinaryPath,
      "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ];
    for (const candidate of candidates) {
      if (candidate && existsSync(candidate)) return candidate;
    }
    return null;
  }

  private async startBrowser(): Promise<PreviewResult<{ port: number }>> {
    const resolveBinary = this.options.resolveChromeBinary ?? this.defaultResolveChromeBinary;
    const binary = resolveBinary.call(this);
    if (!binary) {
      this.browserState = "unavailable";
      this.unavailableReason = "browser-unavailable";
      this.unavailableDetail = "No Chrome binary found";
      return { ok: false, reason: "browser-unavailable" };
    }

    const spawnFn = this.options.spawnFn ?? spawn;
    const profileDir = join(this.options.userDataDir, "preview-browser-profile");
    const child = spawnFn(
      binary,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${profileDir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    this.chromeProcess = child;

    try {
      const { port } = await this.waitForDevToolsBanner(child);
      const webSocketDebuggerUrl = await this.fetchWebSocketDebuggerUrl(port);
      const cdp = new CdpClient(webSocketDebuggerUrl, this.options.cdpFactory);
      await cdp.connect();
      this.cdp = cdp;
      this.port = port;
      this.browserState = "running";
      this.unavailableReason = null;
      this.unavailableDetail = null;
      return { ok: true, port };
    } catch (error) {
      const reason = error instanceof CdpConnectError ? "cdp-connect-failed" : "browser-launch-failed";
      this.browserState = "unavailable";
      this.unavailableReason = reason;
      this.unavailableDetail = errorMessage(error);
      void this.killChrome();
      return { ok: false, reason, detail: errorMessage(error) };
    }
  }

  private async fetchWebSocketDebuggerUrl(port: number): Promise<string> {
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/json/version`);
    } catch (error) {
      throw new CdpConnectError(
        `Failed to fetch /json/version from http://127.0.0.1:${port}: ${errorMessage(error)}`,
      );
    }
    if (!response.ok) {
      throw new CdpConnectError(`GET /json/version returned HTTP ${response.status}`);
    }
    const version = (await response.json()) as { webSocketDebuggerUrl?: string };
    if (!version.webSocketDebuggerUrl) {
      throw new CdpConnectError("Missing webSocketDebuggerUrl in /json/version");
    }
    return version.webSocketDebuggerUrl;
  }

  private async waitForDevToolsBanner(
    child: ChildProcess,
  ): Promise<{ port: number }> {
    const { promise, resolve, reject } = Promise.withResolvers<{ port: number }>();
    let settled = false;
    let buffer = "";
    const onData = (chunk: Buffer | string): void => {
      if (settled) return;
      buffer = (buffer + chunk.toString()).slice(-8192);
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (!match) return;
      let parsed: URL;
      try {
        parsed = new URL(match[1]);
      } catch {
        settled = true;
        cleanup();
        reject(new Error(`Malformed DevTools endpoint: ${match[1]}`));
        return;
      }
      if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
        settled = true;
        cleanup();
        reject(new Error(`Non-loopback DevTools endpoint: ${match[1]}`));
        return;
      }
      const port = Number(parsed.port);
      if (!Number.isInteger(port) || port <= 0) {
        settled = true;
        cleanup();
        reject(new Error(`Malformed DevTools port in: ${match[1]}`));
        return;
      }
      settled = true;
      cleanup();
      resolve({ port });
    };
    const onExit = (code: number | null, signal: string | null): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          `Chrome exited before announcing a DevTools endpoint (code=${code}, signal=${signal})`,
        ),
      );
    };
    const onError = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Failed to launch Chrome: ${errorMessage(error)}`));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("exit", onExit);
      child.off("error", onError);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          `Timed out waiting for DevTools endpoint (${DEVTOOLS_BANNER_TIMEOUT_MS}ms)`,
        ),
      );
    }, DEVTOOLS_BANNER_TIMEOUT_MS);
    timer.unref?.();
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", onExit);
    child.once("error", onError);
    return promise;
  }

  private async killChrome(): Promise<void> {
    const child = this.chromeProcess;
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
    }
    if (child.exitCode !== null || child.signalCode !== null) return;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => resolve(false), CHROME_KILL_GRACE_MS);
    timer.unref?.();
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
    const exited = await promise;
    if (!exited && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  }

  // ---------------------------------------------------------------------------
  // Source validation
  // ---------------------------------------------------------------------------

  private validateWebUrl(url: string): PreviewResult<{ url: string }> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, reason: "invalid-url" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, reason: "invalid-url", detail: "Only http/https are allowed" };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, reason: "invalid-url", detail: "URL credentials are not allowed" };
    }
    return { ok: true, url };
  }

  private resolveLocalHtmlPath(
    source: Extract<PreviewSource, { kind: "local-html" }>,
  ): PreviewResult<{ url: string }> {
    const { projectPath, filePath } = source;
    if (!projectPath.trim() || !filePath.trim()) {
      return { ok: false, reason: "invalid-path", detail: "projectPath/filePath required" };
    }
    if (!/\.(html?|htm)$/i.test(filePath)) {
      return { ok: false, reason: "invalid-path", detail: "filePath must end in .html/.htm" };
    }
    if (isAbsolute(filePath)) {
      return { ok: false, reason: "invalid-path", detail: "filePath must be relative to projectPath" };
    }
    const projectResolved = resolve(projectPath);
    const candidate = resolve(projectResolved, filePath);
    const rel = relative(projectResolved, candidate);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      return { ok: false, reason: "invalid-path", detail: "filePath escapes projectPath" };
    }
    return { ok: true, url: `file://${encodeURI(candidate)}` };
  }

  // ---------------------------------------------------------------------------
  // View lifecycle
  // ---------------------------------------------------------------------------

  private createWebContentsView(previewId: string): WebContentsView {
    const webPreferences: WebPreferences = {
      preload: this.resolvePreloadPath(),
      additionalArguments: [`--code-wave-preview-id=${previewId}`],
      contextIsolation: true,
      nodeIntegration: false,
      // The preview preload is bundled as ESM (.mjs); sandboxed renderers only
      // accept CommonJS preloads, so this must stay non-sandboxed — matching the
      // main window preload. The preview page itself is still isolated
      // (contextIsolation + no Node integration).
      sandbox: false,
      backgroundThrottling: false,
    };
    const factory = this.options.webContentsViewFactory ?? defaultWebContentsViewFactory;
    return factory(webPreferences);
  }

  private resolvePreloadPath(): string {
    const candidates = [
      join(here, "../preload/web-preview.mjs"),
      join(here, "../preload/web-preview.js"),
    ];
    return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
  }

  /**
   * Detaches and closes a preview view. Safe to call when the owner window or
   * the webContents are already destroyed.
   */
  private destroyView(view: WebContentsView, ownerWindow: BrowserWindow): void {
    const wc = view.webContents;
    try {
      if (!wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach();
    } catch (error) {
      console.warn("[preview-browser-manager] debugger detach failed:", error);
    }
    try {
      view.setVisible(false);
    } catch {
      // View already gone (e.g. owner window destroyed).
    }
    try {
      if (!ownerWindow.isDestroyed()) {
        ownerWindow.contentView.removeChildView(view);
      }
    } catch {
      // Window mid-teardown.
    }
    try {
      if (!wc.isDestroyed()) wc.close();
    } catch {
      // webContents already closed.
    }
  }

  /** True when `window` currently hosts the preview (popup while fullscreen). */
  private isCurrentHost(record: PreviewRecord, window: BrowserWindow): boolean {
    if (record.fullscreenWindow) return record.fullscreenWindow.id === window.id;
    return record.ownerWindow.id === window.id;
  }

  // ---------------------------------------------------------------------------
  // Fullscreen migration
  // ---------------------------------------------------------------------------

  /**
   * Moves the preview view from the owner window into a fresh popup window.
   * On any failure the view is restored to the owner and the popup destroyed.
   */
  private async expandToFullscreen(record: PreviewRecord): Promise<PreviewResult<object>> {
    const factory = this.options.previewWindowFactory;
    if (!factory) {
      return {
        ok: false,
        reason: "fullscreen-failed",
        detail: "preview window factory not configured",
      };
    }
    let popup: BrowserWindow | undefined;
    try {
      const created = factory(record.previewId);
      popup = created;
      const owner = record.ownerWindow;
      const view = record.view;
      if (!owner.isDestroyed()) owner.contentView.removeChildView(view);
      created.contentView.addChildView(view);
      record.fullscreenWindow = created;
      const bounds = created.getContentBounds();
      if (bounds.width <= 0 || bounds.height <= 0) {
        // The popup has not laid out yet; keep the view hidden until the
        // popup renderer reports real bounds via setBounds.
        view.setVisible(false);
      } else {
        view.setVisible(true);
        view.setBounds(bounds);
      }
      const onClosed = (): void => this.handleFullscreenWindowClosed(record, created);
      created.on("closed", onClosed);
      record.offFullscreenClosed = () => {
        created.off("closed", onClosed);
      };
      this.emitEvent({
        type: "fullscreen-changed",
        previewId: record.previewId,
        fullscreen: true,
      });
      return { ok: true };
    } catch (error) {
      if (popup) {
        // Clear state before destroying so a `closed` emission from
        // `popup.destroy()` cannot re-enter the collapse path.
        record.fullscreenWindow = undefined;
        record.offFullscreenClosed?.();
        record.offFullscreenClosed = undefined;
        const owner = record.ownerWindow;
        const view = record.view;
        try {
          if (!popup.isDestroyed()) popup.contentView.removeChildView(view);
        } catch {
          // Popup mid-teardown.
        }
        try {
          if (!owner.isDestroyed()) owner.contentView.addChildView(view);
        } catch {
          // Owner window gone.
        }
        try {
          if (!popup.isDestroyed()) popup.destroy();
        } catch {
          // Popup already closed.
        }
      }
      return { ok: false, reason: "fullscreen-failed", detail: errorMessage(error) };
    }
  }

  /**
   * Shared collapse path used by `setFullscreen(false)` and the popup's
   * `closed` event: moves the view back into the owner window, destroys the
   * popup (unless it already closed) and broadcasts `fullscreen-changed`.
   * Idempotent; never reloads the view.
   */
  private collapseFromFullscreen(
    record: PreviewRecord,
    opts: { skipDestroy?: boolean; emit?: boolean } = {},
  ): void {
    const popup = record.fullscreenWindow;
    if (!popup) return;
    // Detach the listener before destroying so a `closed` emission from
    // `popup.destroy()` cannot re-enter this path.
    record.offFullscreenClosed?.();
    record.offFullscreenClosed = undefined;
    record.fullscreenWindow = undefined;
    const view = record.view;
    try {
      // Attempt removal even when the popup already reports destroyed: the
      // `closed` event fires after `destroyed`, and the contentView can still
      // hold the view in that window. Errors surface for windows mid-teardown.
      popup.contentView.removeChildView(view);
    } catch {
      // Popup contentView already gone.
    }
    const owner = record.ownerWindow;
    try {
      if (!owner.isDestroyed()) owner.contentView.addChildView(view);
    } catch {
      // Owner window gone; the caller destroys the view.
    }
    if (!opts.skipDestroy) {
      try {
        if (!popup.isDestroyed()) popup.destroy();
      } catch {
        // Popup already closed.
      }
    }
    if (opts.emit !== false) {
      this.emitEvent({
        type: "fullscreen-changed",
        previewId: record.previewId,
        fullscreen: false,
      });
    }
  }

  /** Popup `closed` handler: fold the view back into the owner window only. */
  private handleFullscreenWindowClosed(record: PreviewRecord, popup: BrowserWindow): void {
    // Only the recorded popup may collapse the preview; the listener is
    // detached before the popup is destroyed, so this is normally a no-op.
    if (record.fullscreenWindow !== popup) return;
    this.collapseFromFullscreen(record, { skipDestroy: true });
  }

  private attachWindowListeners(window: BrowserWindow): void {
    const existing = this.windowBindings.get(window.id);
    if (existing) {
      existing.count += 1;
      return;
    }
    const onGone = (): void => this.handleWindowGone(window);
    window.on("closed", onGone);
    this.windowBindings.set(window.id, {
      count: 1,
      off: () => {
        window.off("closed", onGone);
      },
    });
  }

  /** Closes every preview owned by `window`; idempotent across closed/destroyed. */
  private handleWindowGone(window: BrowserWindow): void {
    const binding = this.windowBindings.get(window.id);
    if (!binding) return;
    binding.off();
    this.windowBindings.delete(window.id);
    const ids = [...this.previewRecords.values()]
      .filter((record) => record.ownerWindow.id === window.id)
      .map((record) => record.previewId);
    for (const id of ids) {
      const record = this.previewRecords.get(id);
      if (!record) continue;
      // Destroy the popup and detach its listener before tearing down.
      this.collapseFromFullscreen(record, { emit: false });
      this.teardownRecord(record);
      this.destroyView(record.view, record.ownerWindow);
      this.emitEvent({ type: "closed", previewId: id });
    }
  }

  private releaseWindowBinding(window: BrowserWindow): void {
    const binding = this.windowBindings.get(window.id);
    if (!binding) return;
    binding.count -= 1;
    if (binding.count > 0) return;
    binding.off();
    this.windowBindings.delete(window.id);
  }

  // ---------------------------------------------------------------------------
  // Snapshot / events
  // ---------------------------------------------------------------------------

  private buildSnapshot(record: PreviewRecord): PreviewSnapshot {
    const wc = record.view.webContents;
    return {
      previewId: record.previewId,
      url: wc.getURL() || record.url,
      title: wc.getTitle(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      loading: wc.isLoading(),
    };
  }

  private refreshSnapshot(record: PreviewRecord): void {
    const wc = record.view.webContents;
    if (wc.isDestroyed()) return;
    let snapshot: PreviewSnapshot;
    try {
      snapshot = this.buildSnapshot(record);
    } catch (error) {
      console.error("[preview-browser-manager] snapshot refresh failed:", error);
      return;
    }
    this.emitEvent({ type: "snapshot-updated", preview: snapshot });
  }

  private snapshotAndNotify(record: PreviewRecord): PreviewSnapshot {
    const snapshot = this.buildSnapshot(record);
    this.emitEvent({ type: "snapshot-updated", preview: snapshot });
    return snapshot;
  }

  private emitEvent(event: WebPreviewEvent): void {
    for (const listener of [...this.eventListeners]) {
      try {
        listener(event);
      } catch (error) {
        console.error("[preview-browser-manager] event listener failed:", error);
      }
    }
  }

  private requirePreview(previewId: string): PreviewRecord | undefined {
    return this.previewRecords.get(previewId);
  }

  private teardownRecord(record: PreviewRecord): void {
    record.cleanup?.();
    record.cleanup = undefined;
    this.previewRecords.delete(record.previewId);
    this.diagnostics.delete(record.previewId);
    this.releaseWindowBinding(record.ownerWindow);
  }

  // ---------------------------------------------------------------------------
  // webContents event listeners + diagnostics
  // ---------------------------------------------------------------------------

  private attachWebContentsListeners(record: PreviewRecord): void {
    const wc = record.view.webContents;
    const refresh = (): void => this.refreshSnapshot(record);
    wc.on("did-start-loading", refresh);
    wc.on("did-finish-load", refresh);
    wc.on("did-navigate", refresh);
    wc.on("did-navigate-in-page", refresh);
    wc.on("page-title-updated", refresh);

    const onConsoleMessage = (
      details: Electron.Event<Electron.WebContentsConsoleMessageEventParams>,
    ): void => {
      if (details.level !== "error") return;
      const entry: PreviewConsoleEntry = {
        level: "error",
        text: details.message,
        ...(details.sourceId ? { url: details.sourceId } : {}),
        ...(Number.isFinite(details.lineNumber) ? { line: details.lineNumber + 1 } : {}),
      };
      this.pushDiagnostic(record.previewId, "console", entry);
      this.emitEvent({ type: "console", previewId: record.previewId, entry });
    };
    wc.on("console-message", onConsoleMessage);

    const onFoundInPage = (
      _event: Electron.Event,
      result: { activeMatchOrdinal?: number; matches?: number },
    ): void => {
      this.emitEvent({
        type: "found-in-page",
        previewId: record.previewId,
        activeMatchOrdinal: result.activeMatchOrdinal ?? 0,
        matches: result.matches ?? 0,
      });
    };
    wc.on("found-in-page", onFoundInPage);

    const onBeforeInput = (
      event: { preventDefault: () => void },
      input: {
        type?: string;
        key?: string;
        code?: string;
        meta?: boolean;
        control?: boolean;
        alt?: boolean;
        shift?: boolean;
        isAutoRepeat?: boolean;
      },
    ): void => {
      if (input.type !== "keyDown" || input.isAutoRepeat) return;
      if (input.alt || input.shift) return;
      if (!input.meta && !input.control) return;
      const key = input.key?.toLowerCase();
      if (key !== "f" && input.code !== "KeyF") return;
      event.preventDefault();
      this.emitEvent({ type: "find-requested", previewId: record.previewId });
    };
    wc.on("before-input-event", onBeforeInput);

    const offDebugger = this.attachNetworkDebugger(record);

    record.cleanup = () => {
      wc.off("did-start-loading", refresh);
      wc.off("did-finish-load", refresh);
      wc.off("did-navigate", refresh);
      wc.off("did-navigate-in-page", refresh);
      wc.off("page-title-updated", refresh);
      wc.off("console-message", onConsoleMessage);
      wc.off("found-in-page", onFoundInPage);
      wc.off("before-input-event", onBeforeInput);
      offDebugger();
    };
  }

  /** Attaches the CDP debugger to collect network failures; never affects the page. */
  private attachNetworkDebugger(record: PreviewRecord): () => void {
    const wc = record.view.webContents;
    const dbg = wc.debugger;
    const onMessage = (
      _event: Electron.Event,
      method: string,
      params: Record<string, unknown>,
    ): void => {
      this.handleDebuggerMessage(record, method, params);
    };
    dbg.on("message", onMessage);
    try {
      dbg.attach("1.3");
    } catch (error) {
      console.warn("[preview-browser-manager] debugger attach failed:", error);
      return () => {
        dbg.off("message", onMessage);
      };
    }
    void dbg
      .sendCommand("Network.enable")
      .catch((error: unknown) => {
        console.warn("[preview-browser-manager] Network.enable failed:", error);
      });
    return () => {
      dbg.off("message", onMessage);
      try {
        if (dbg.isAttached()) dbg.detach();
      } catch (error) {
        console.warn("[preview-browser-manager] debugger detach failed:", error);
      }
    };
  }

  private handleDebuggerMessage(
    record: PreviewRecord,
    method: string,
    params: Record<string, unknown>,
  ): void {
    const requestKey = (requestId: string): string =>
      `${record.view.webContents.id}:${requestId}`;
    if (method === "Network.requestWillBeSent") {
      const p = params as RequestWillBeSentParams;
      if (!p.requestId || !p.request) return;
      this.requestTrackers.set(requestKey(p.requestId), {
        method: p.request.method ?? "",
        url: p.request.url ?? "",
      });
      if (this.requestTrackers.size > REQUEST_TRACKER_CAP) {
        const oldest = this.requestTrackers.keys().next().value;
        if (oldest !== undefined) this.requestTrackers.delete(oldest);
      }
      return;
    }
    if (method === "Network.loadingFailed") {
      const p = params as LoadingFailedParams;
      const tracked = p.requestId
        ? this.requestTrackers.get(requestKey(p.requestId))
        : undefined;
      const failure: PreviewNetworkFailure = {
        method: tracked?.method ?? "",
        url: tracked?.url ?? "",
        ...(p.errorText ? { errorText: p.errorText } : {}),
      };
      this.pushDiagnostic(record.previewId, "network", failure);
      this.emitEvent({ type: "network-failure", previewId: record.previewId, failure });
      return;
    }
    if (method === "Network.responseReceived") {
      const p = params as ResponseReceivedParams;
      if (!p.response) return;
      const status = p.response.status;
      if (typeof status !== "number" || status < 400) return;
      const tracked = p.requestId
        ? this.requestTrackers.get(requestKey(p.requestId))
        : undefined;
      const failure: PreviewNetworkFailure = {
        method: tracked?.method ?? "",
        url: p.response.url ?? "",
        status,
      };
      this.pushDiagnostic(record.previewId, "network", failure);
      this.emitEvent({ type: "network-failure", previewId: record.previewId, failure });
    }
  }

  private pushDiagnostic(
    previewId: string,
    kind: "console" | "network",
    entry: PreviewConsoleEntry | PreviewNetworkFailure,
  ): void {
    const cached = this.diagnostics.get(previewId);
    if (!cached) return;
    if (kind === "console") {
      cached.consoleEntries.push(entry as PreviewConsoleEntry);
      if (cached.consoleEntries.length > DIAGNOSTICS_CAP) {
        cached.consoleEntries.splice(0, cached.consoleEntries.length - DIAGNOSTICS_CAP);
      }
    } else {
      cached.networkFailures.push(entry as PreviewNetworkFailure);
      if (cached.networkFailures.length > DIAGNOSTICS_CAP) {
        cached.networkFailures.splice(0, cached.networkFailures.length - DIAGNOSTICS_CAP);
      }
    }
  }

  /**
   * Resolves on `did-finish-load`; rejects on a main-frame `did-fail-load`
   * (ignoring `ERR_ABORTED`, which merely means the navigation was superseded)
   * or after the timeout.
   */
  private waitForLoadEvent(webContents: WebContents, timeoutMs: number): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    let settled = false;
    const onFinish = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onFail = (
      _event: Electron.Event,
      errorCode: number,
      errorDescription: string,
      _validatedURL: string,
      isMainFrame: boolean,
    ): void => {
      if (settled || !isMainFrame || errorCode === ERR_ABORTED) return;
      settled = true;
      cleanup();
      reject(new Error(`Failed to load page (code=${errorCode}): ${errorDescription}`));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      webContents.off("did-finish-load", onFinish);
      webContents.off("did-fail-load", onFail);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timed out waiting for did-finish-load (${timeoutMs}ms)`));
    }, timeoutMs);
    timer.unref?.();
    webContents.once("did-finish-load", onFinish);
    webContents.on("did-fail-load", onFail);
    return promise;
  }

  private buildElementDescription(payload: InspectElementPayload): PreviewElementDescription {
    const tagName = (payload.tagName ?? "element").toLowerCase();
    const text = (payload.text ?? "").slice(0, 1000);
    const semantics = [payload.role, payload.name, payload.ariaLabel]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .join(" / ");
    const lines = [
      `网页元素（${payload.pageUrl ?? ""}）`,
      `选择器：${payload.selector ?? ""}`,
      `标签：${tagName}`,
      `文本：${text}`,
    ];
    if (semantics.length > 0) lines.push(`语义：${semantics}`);
    return {
      text: lines.join("\n"),
      selector: payload.selector ?? "",
      tagName,
      url: payload.pageUrl ?? "",
    };
  }
}

class CdpConnectError extends Error {}

/** Builds the self-contained IIFE used to describe the element at (x, y). */
function INSPECT_ELEMENT_IIFE(x: number, y: number): string {
  return `(() => {
  const el = document.elementFromPoint(${x}, ${y});
  if (!el || !(el instanceof Element)) return { found: false };
  const escape = (value) =>
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(value)
      : String(value).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&");
  const classPart = (node) => {
    const classes =
      typeof node.className === "string"
        ? node.className.split(/\\s+/).filter(Boolean)
        : [];
    return classes.slice(0, 2).map((c) => "." + escape(c)).join("");
  };
  const nthOfType = (node) => {
    const parent = node.parentElement;
    if (!parent) return 1;
    const siblings = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
    return siblings.indexOf(node) + 1;
  };
  const buildSelector = (node) => {
    if (node.id) {
      const idSelector = "#" + escape(node.id);
      try {
        if (document.querySelectorAll(idSelector).length === 1) return idSelector;
      } catch { /* fall through to path selector */ }
    }
    if (node === document.body) return "body";
    const parts = [];
    let current = node;
    while (current && current !== document.body) {
      parts.unshift(
        current.tagName.toLowerCase() +
          classPart(current) +
          ":nth-of-type(" + nthOfType(current) + ")",
      );
      current = current.parentElement;
    }
    return "body " + parts.join(" > ");
  };
  const attr = (name) => (el.getAttribute ? el.getAttribute(name) : null);
  const text = (el.textContent || "").trim().slice(0, 1000);
  return {
    found: true,
    pageUrl: location.href,
    tagName: el.tagName.toLowerCase(),
    text: text || undefined,
    id: el.id || undefined,
    className: typeof el.className === "string" ? el.className : undefined,
    role: attr("role"),
    name: attr("name"),
    ariaLabel: attr("aria-label"),
    href: attr("href") || undefined,
    src: attr("src") || undefined,
    selector: buildSelector(el),
  };
})()`;
}
