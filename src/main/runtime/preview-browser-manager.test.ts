import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { PreviewSource, WebPreviewEvent } from "@shared/contracts/ipc";
import type { CdpSocket } from "./cdp-client";

// The manager constructs WebContentsView from "electron" at runtime. Tests
// always inject their own view factory, so a stub keeps the module loadable
// under vitest's node environment.
vi.mock("electron", () => ({
  WebContentsView: class {},
  BrowserWindow: class {},
}));

import type { BrowserWindow } from "electron";
import type { PreviewBrowserManagerOptions } from "./preview-browser-manager";
import { PreviewBrowserManager } from "./preview-browser-manager";

type SentMessage = {
  id: number;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
};

const defaultRespond = (
  message: SentMessage,
): { result?: unknown; error?: { code?: number; message?: string } } | null => {
  switch (message.method) {
    case "Target.createTarget":
      return { result: { targetId: "target-1" } };
    case "Target.attachToTarget":
      return { result: { sessionId: "session-1" } };
    case "Target.closeTarget":
      return { result: { success: true } };
    case "Page.captureScreenshot":
      return { result: { data: "c2NyZWVuc2hvdA==" } };
    case "Page.getNavigationHistory":
      return {
        result: {
          currentIndex: 0,
          entries: [{ id: 1, url: "http://example.com/", title: "Example" }],
        },
      };
    case "Page.navigate":
      return { result: { frameId: "frame-1" } };
    case "Page.navigateToHistoryEntry":
      return { result: {} };
    case "Page.reload":
      return { result: {} };
    case "Runtime.evaluate":
      return { result: { result: { type: "string", value: "" } } };
    default:
      return { result: {} };
  }
};

class FakeCdpSocket {
  readonly url: string;
  sent: SentMessage[] = [];
  closed = false;
  autoRespond: (message: SentMessage) => {
    result?: unknown;
    error?: { code?: number; message?: string };
  } | null;
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  constructor(url: string) {
    this.url = url;
    this.autoRespond = defaultRespond;
    queueMicrotask(() => this.emit("open"));
  }

  on(event: string, listener: (...args: unknown[]) => void): unknown {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  send(data: string): unknown {
    const message = JSON.parse(data) as SentMessage;
    this.sent.push(message);
    const response = this.autoRespond(message);
    if (response) {
      this.emit("message", JSON.stringify({ id: message.id, ...response }));
    }
    // Real Chrome fires Page.loadEventFired shortly after a navigation;
    // simulating it keeps navigate from waiting out the 15s timeout.
    if (message.method === "Page.navigate") {
      this.emitEvent("Page.loadEventFired", { frameId: "frame-1" }, message.sessionId);
    }
    return undefined;
  }

  close(): unknown {
    this.closed = true;
    this.emit("close", 1000, "normal");
    return undefined;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      listener(...args);
    }
  }

  emitEvent(method: string, params: unknown, sessionId?: string): void {
    this.emit(
      "message",
      JSON.stringify({ method, params, ...(sessionId ? { sessionId } : {}) }),
    );
  }

  sentMethods(): string[] {
    return this.sent.map((message) => message.method);
  }

  sentFor(method: string): SentMessage[] {
    return this.sent.filter((message) => message.method === method);
  }
}

class FakeChromeProcess extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: string | null = null;
  killed: string | null = null;

  kill(signal?: string | number): boolean {
    this.killed = signal === undefined ? "SIGTERM" : String(signal);
    this.exitCode = 0;
    this.signalCode = null;
    this.emit("exit", 0, null);
    return true;
  }

  announceDevTools(port: number, host = "127.0.0.1"): void {
    this.stderr.write(
      `[fake] DevTools listening on ws://${host}:${port}/devtools/browser/fake\n`,
    );
  }
}

// ---------------------------------------------------------------------------
// Native WebContentsView fakes
// ---------------------------------------------------------------------------

class FakeNavigationHistory {
  entries: string[] = ["about:blank"];
  index = 0;
  readonly canGoBack = vi.fn(() => this.index > 0);
  readonly canGoForward = vi.fn(() => this.index < this.entries.length - 1);
  readonly goBack = vi.fn(() => {
    if (this.index > 0) this.index -= 1;
  });
  readonly goForward = vi.fn(() => {
    if (this.index < this.entries.length - 1) this.index += 1;
  });
}

class FakeDebugger extends EventEmitter {
  attached = false;
  readonly attach = vi.fn((_protocolVersion: string) => {
    this.attached = true;
  });
  readonly detach = vi.fn(() => {
    this.attached = false;
  });
  readonly isAttached = vi.fn(() => this.attached);
  readonly sendCommand = vi.fn(
    async (_method: string, _params?: Record<string, unknown>): Promise<Record<string, unknown>> => ({}),
  );

  emitMessage(method: string, params: Record<string, unknown>): void {
    this.emit(
      "message",
      { preventDefault: () => {}, defaultPrevented: false },
      method,
      params,
    );
  }
}

class FakeWebContents extends EventEmitter {
  readonly id: number;
  private readonly failLoads: boolean;
  url = "about:blank";
  title = "";
  loading = false;
  destroyed = false;
  readonly navigationHistory = new FakeNavigationHistory();
  readonly debugger = new FakeDebugger();

  readonly loadURL = vi.fn((url: string) => {
    this.url = url;
    this.loading = true;
    this.emit("did-start-loading");
    if (this.failLoads) {
      this.loading = false;
      // openPreview/navigate swallow load-event rejections, so a hard failure
      // is only observable as navigation-failed when loadURL throws
      // synchronously (as Electron does). Emitting did-finish-load first
      // settles the pending waitForLoadEvent so its timeout timer cannot fire
      // later as an unhandled rejection.
      this.emit("did-finish-load");
      throw new Error(`Failed to load page (code=-105): ERR_NAME_NOT_RESOLVED`);
    }
    queueMicrotask(() => {
      if (this.destroyed) return;
      this.loading = false;
      this.emit("did-finish-load");
      this.emit("did-navigate", {}, url, 200, "OK");
    });
    return Promise.resolve();
  });

  readonly reload = vi.fn(() => {
    this.loading = true;
    this.emit("did-start-loading");
    queueMicrotask(() => {
      if (this.destroyed) return;
      this.loading = false;
      this.emit("did-finish-load");
    });
    return Promise.resolve();
  });

  readonly close = vi.fn(() => {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("destroyed");
  });

  readonly executeJavaScript = vi.fn(
    async (_code: string, _userGesture?: boolean): Promise<unknown> => ({}),
  );
  readonly send = vi.fn();
  readonly getURL = vi.fn(() => this.url);
  readonly getTitle = vi.fn(() => this.title);
  readonly isLoading = vi.fn(() => this.loading);
  readonly isDestroyed = vi.fn(() => this.destroyed);
  readonly findInPage = vi.fn();
  readonly stopFindInPage = vi.fn();

  constructor(id: number, failLoads = false) {
    super();
    this.id = id;
    this.failLoads = failLoads;
  }
}

class FakeWebContentsView {
  readonly webContents: FakeWebContents;
  visible = true;
  bounds: { x: number; y: number; width: number; height: number } = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };
  readonly setVisible = vi.fn((visible: boolean) => {
    this.visible = visible;
  });
  readonly setBounds = vi.fn(
    (bounds: { x: number; y: number; width: number; height: number }) => {
      this.bounds = bounds;
    },
  );

  constructor(webContents: FakeWebContents) {
    this.webContents = webContents;
  }
}

class FakeContentView {
  readonly children: FakeWebContentsView[] = [];
  readonly addChildView = vi.fn((view: FakeWebContentsView) => {
    this.children.push(view);
  });
  readonly removeChildView = vi.fn((view: FakeWebContentsView) => {
    const index = this.children.indexOf(view);
    if (index >= 0) this.children.splice(index, 1);
  });
}

class FakeOwnerWindow extends EventEmitter {
  readonly id: number;
  readonly contentView = new FakeContentView();
  destroyed = false;
  readonly isDestroyed = vi.fn(() => this.destroyed);

  constructor(id: number) {
    super();
    this.id = id;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("destroyed");
    this.emit("closed");
  }
}

class FakePopupWindow extends EventEmitter {
  readonly id: number;
  readonly contentView = new FakeContentView();
  bounds: { x: number; y: number; width: number; height: number };
  destroyed = false;
  readonly getContentBounds = vi.fn(() => this.bounds);
  readonly isDestroyed = vi.fn(() => this.destroyed);
  readonly destroy = vi.fn(() => {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("destroyed");
    this.emit("closed");
  });

  constructor(
    id: number,
    bounds: { x: number; y: number; width: number; height: number } = {
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    },
  ) {
    super();
    this.id = id;
    this.bounds = bounds;
  }
}

type OwnerWindowArg = Parameters<PreviewBrowserManager["openPreview"]>[1];

const asOwnerWindow = (win: FakeOwnerWindow): OwnerWindowArg =>
  win as unknown as OwnerWindowArg;

type Harness = {
  manager: PreviewBrowserManager;
  chrome: FakeChromeProcess;
  spawnCalls: Array<{ binary: string; args: string[] }>;
  socket: () => FakeCdpSocket | null;
  views: () => FakeWebContentsView[];
  popups: () => FakePopupWindow[];
};

function makeManager(
  overrides?: Partial<PreviewBrowserManagerOptions>,
  viewDefaults: { failLoads?: boolean } = {},
  popupDefaults: { bounds?: { x: number; y: number; width: number; height: number } } = {},
): Harness {
  const chrome = new FakeChromeProcess();
  const sockets: FakeCdpSocket[] = [];
  const spawnCalls: Array<{ binary: string; args: string[] }> = [];
  const views: FakeWebContentsView[] = [];
  const popups: FakePopupWindow[] = [];
  let nextWebContentsId = 1;
  let nextPopupId = 1000;
  const popupBounds =
    popupDefaults.bounds ?? { x: 0, y: 0, width: 800, height: 600 };
  const manager = new PreviewBrowserManager({
    userDataDir: "/tmp/cw-test",
    resolveChromeBinary: () => "/Applications/Fake Chrome.app",
    spawnFn: ((binary: string, args: string[]) => {
      spawnCalls.push({ binary, args });
      return chrome;
    }) as unknown as PreviewBrowserManagerOptions["spawnFn"],
    cdpFactory: (url) => {
      const socket = new FakeCdpSocket(url);
      sockets.push(socket);
      return socket as unknown as CdpSocket;
    },
    webContentsViewFactory: ((_webPreferences: unknown) => {
      const view = new FakeWebContentsView(
        new FakeWebContents(nextWebContentsId, viewDefaults.failLoads === true),
      );
      nextWebContentsId += 1;
      views.push(view);
      return view;
    }) as unknown as PreviewBrowserManagerOptions["webContentsViewFactory"],
    previewWindowFactory: ((_previewId: string) => {
      const popup = new FakePopupWindow(nextPopupId, popupBounds);
      nextPopupId += 1;
      popups.push(popup);
      return popup as unknown as BrowserWindow;
    }) as PreviewBrowserManagerOptions["previewWindowFactory"],
    ...overrides,
  });
  return {
    manager,
    chrome,
    spawnCalls,
    socket: () => sockets[0] ?? null,
    views: () => views,
    popups: () => popups,
  };
}

function makeOwnerWindow(id: number): FakeOwnerWindow {
  return new FakeOwnerWindow(id);
}

async function startManager(h: Harness, port = 9222): Promise<void> {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/fake`,
      }),
    }),
  );
  const started = h.manager.ensureStarted();
  await Promise.resolve();
  h.chrome.announceDevTools(port);
  const result = await started;
  if (!result.ok) throw new Error(`ensureStarted failed: ${JSON.stringify(result)}`);
}

async function openPreview(
  h: Harness,
  source: PreviewSource,
  ownerWindow: FakeOwnerWindow,
): Promise<string> {
  const result = await h.manager.openPreview(source, asOwnerWindow(ownerWindow));
  if (!result.ok) throw new Error(`openPreview failed: ${JSON.stringify(result)}`);
  return result.preview.previewId;
}

const closedIds = (events: WebPreviewEvent[]): string[] =>
  events
    .filter(
      (event): event is Extract<WebPreviewEvent, { type: "closed" }> =>
        event.type === "closed",
    )
    .map((event) => event.previewId)
    .sort();

describe("PreviewBrowserManager", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("ensureStarted (MCP headless Chrome)", () => {
    it("launches headless Chrome with the preview flags and reports the parsed port", async () => {
      const h = makeManager();
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            webSocketDebuggerUrl: "ws://127.0.0.1:9333/devtools/browser/fake",
          }),
        }),
      );
      const started = h.manager.ensureStarted();
      await Promise.resolve();
      h.chrome.announceDevTools(9333);
      const result = await started;

      expect(result).toEqual({ ok: true, port: 9333 });
      expect(h.manager.getStatus()).toEqual({ state: "running", port: 9333 });
      expect(h.spawnCalls.length).toBe(1);
      expect(h.spawnCalls[0].binary).toBe("/Applications/Fake Chrome.app");
      expect(h.spawnCalls[0].args).toEqual(
        expect.arrayContaining([
          "--headless=new",
          "--remote-debugging-port=0",
          "--user-data-dir=/tmp/cw-test/preview-browser-profile",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-extensions",
        ]),
      );
      expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:9333/json/version");
      expect(h.socket()).not.toBeNull();
    });

    it("accepts a localhost endpoint", async () => {
      const h = makeManager();
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            webSocketDebuggerUrl: "ws://127.0.0.1:9444/devtools/browser/fake",
          }),
        }),
      );
      const started = h.manager.ensureStarted();
      await Promise.resolve();
      h.chrome.announceDevTools(9444, "localhost");
      const result = await started;
      expect(result).toEqual({ ok: true, port: 9444 });
    });

    it("returns browser-unavailable when no Chrome binary exists", async () => {
      const h = makeManager({ resolveChromeBinary: () => null });
      const result = await h.manager.ensureStarted();
      expect(result).toEqual({ ok: false, reason: "browser-unavailable" });
      expect(h.manager.getStatus()).toMatchObject({
        state: "unavailable",
        reason: "browser-unavailable",
      });
      expect(h.spawnCalls.length).toBe(0);
    });

    it("rejects and kills Chrome for a non-loopback DevTools endpoint", async () => {
      const h = makeManager();
      const started = h.manager.ensureStarted();
      await Promise.resolve();
      h.chrome.announceDevTools(9222, "0.0.0.0");
      const result = await started;

      expect(result).toMatchObject({ ok: false, reason: "browser-launch-failed" });
      expect(h.chrome.killed).not.toBeNull();
      expect(h.manager.getStatus()).toMatchObject({
        state: "unavailable",
        reason: "browser-launch-failed",
      });
    });

    it("rejects with browser-launch-failed when the banner never arrives", async () => {
      vi.useFakeTimers();
      const h = makeManager();
      const started = h.manager.ensureStarted();
      await vi.advanceTimersByTimeAsync(10_001);
      const result = await started;

      expect(result).toMatchObject({ ok: false, reason: "browser-launch-failed" });
      expect(h.chrome.killed).not.toBeNull();
    });

    it("rejects with browser-launch-failed when spawn emits an error", async () => {
      const h = makeManager();
      const started = h.manager.ensureStarted();
      await Promise.resolve();
      h.chrome.emit("error", new Error("ENOENT"));
      const result = await started;

      expect(result).toMatchObject({ ok: false, reason: "browser-launch-failed" });
      expect(h.chrome.killed).not.toBeNull();
    });

    it("returns cdp-connect-failed when /json/version cannot be fetched", async () => {
      const h = makeManager();
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
      const started = h.manager.ensureStarted();
      await Promise.resolve();
      h.chrome.announceDevTools(9222);
      const result = await started;

      expect(result).toMatchObject({ ok: false, reason: "cdp-connect-failed" });
      expect(h.chrome.killed).not.toBeNull();
    });
  });

  describe("openPreview source validation", () => {
    it("rejects invalid web URLs before touching the browser", async () => {
      const h = makeManager();
      await expect(
        h.manager.openPreview({ kind: "web-url", url: "ftp://example.com/" }, asOwnerWindow(makeOwnerWindow(1))),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-url" });
      await expect(
        h.manager.openPreview({ kind: "web-url", url: "https://user:pass@example.com/" }, asOwnerWindow(makeOwnerWindow(1))),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-url" });
      await expect(
        h.manager.openPreview({ kind: "web-url", url: "not a url" }, asOwnerWindow(makeOwnerWindow(1))),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-url" });
      expect(h.spawnCalls.length).toBe(0);
    });

    it("rejects local-html paths that are absolute, escape the project or are not HTML", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      await expect(
        h.manager.openPreview({ kind: "local-html", projectPath: "/proj", filePath: "/etc/passwd" }, asOwnerWindow(win)),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-path" });
      await expect(
        h.manager.openPreview({ kind: "local-html", projectPath: "/proj", filePath: "../secret.html" }, asOwnerWindow(win)),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-path" });
      await expect(
        h.manager.openPreview({ kind: "local-html", projectPath: "/proj", filePath: "page.txt" }, asOwnerWindow(win)),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-path" });
      await expect(
        h.manager.openPreview({ kind: "local-html", projectPath: "", filePath: "page.html" }, asOwnerWindow(win)),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-path" });
      expect(h.spawnCalls.length).toBe(0);
    });
  });

  describe("preview lifecycle (native WebContentsView)", () => {
    it("opens a web URL in a WebContentsView without touching CDP", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const result = await h.manager.openPreview(
        { kind: "web-url", url: "https://example.com/" },
        asOwnerWindow(win),
      );
      if (!result.ok) throw new Error("expected success");

      const view = h.views()[0];
      expect(view).toBeDefined();
      expect(win.contentView.addChildView).toHaveBeenCalledWith(view);
      expect(view.webContents.loadURL).toHaveBeenCalledWith("https://example.com/");
      expect(result.preview.previewId).toBeTypeOf("string");
      // Previews are native views: no headless Chrome is spawned and no CDP
      // screenshot pipeline is involved.
      expect(h.spawnCalls.length).toBe(0);
      expect(h.socket()).toBeNull();
    });

    it("searches the page and reports find shortcuts and match counts", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => {
        events.push(event);
      });
      const opened = await h.manager.openPreview(
        { kind: "web-url", url: "https://example.com/" },
        asOwnerWindow(win),
      );
      if (!opened.ok) throw new Error("expected success");
      const view = h.views()[0];

      await expect(h.manager.findInPage(opened.preview.previewId, "   ")).resolves.toEqual({
        ok: true,
      });
      expect(view.webContents.stopFindInPage).toHaveBeenCalledWith("clearSelection");
      expect(view.webContents.findInPage).not.toHaveBeenCalled();

      await expect(
        h.manager.findInPage(opened.preview.previewId, "Example", { forward: false, findNext: true }),
      ).resolves.toEqual({ ok: true });
      expect(view.webContents.findInPage).toHaveBeenCalledWith("Example", {
        forward: false,
        findNext: true,
      });

      view.webContents.emit(
        "found-in-page",
        {},
        { activeMatchOrdinal: 1, matches: 3, finalUpdate: true },
      );
      expect(events).toContainEqual({
        type: "found-in-page",
        previewId: opened.preview.previewId,
        activeMatchOrdinal: 1,
        matches: 3,
      });

      const prevented = { preventDefault: vi.fn() };
      view.webContents.emit("before-input-event", prevented, {
        type: "keyDown",
        key: "f",
        meta: true,
      });
      expect(prevented.preventDefault).toHaveBeenCalled();
      expect(events).toContainEqual({
        type: "find-requested",
        previewId: opened.preview.previewId,
      });

      view.webContents.emit("before-input-event", { preventDefault: vi.fn() }, {
        type: "keyDown",
        key: "f",
        meta: true,
        shift: true,
      });
      expect(events.filter((event) => event.type === "find-requested")).toHaveLength(1);

      await expect(h.manager.stopFindInPage(opened.preview.previewId)).resolves.toEqual({
        ok: true,
      });
      await expect(h.manager.findInPage("missing", "Example")).resolves.toEqual({
        ok: false,
        reason: "preview-not-found",
      });
    });

    it("navigates local-html sources to an encoded file:// URL", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      await openPreview(h, {
        kind: "local-html",
        projectPath: "/proj",
        filePath: "sub/my page.html",
      }, win);
      const view = h.views()[0];
      expect(view.webContents.loadURL).toHaveBeenCalledWith(
        "file:///proj/sub/my%20page.html",
      );
    });

    it("returns a navigation-only snapshot without imageDataUrl or viewport", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const result = await h.manager.openPreview(
        { kind: "web-url", url: "https://example.com/" },
        asOwnerWindow(win),
      );
      if (!result.ok) throw new Error("expected success");

      expect(result.preview).toEqual({
        previewId: expect.any(String),
        url: "https://example.com/",
        title: "",
        canGoBack: false,
        canGoForward: false,
        loading: false,
      });
      expect(result.preview).not.toHaveProperty("imageDataUrl");
      expect(result.preview).not.toHaveProperty("viewport");
    });

    it("fails with navigation-failed when the main frame load fails", async () => {
      const h = makeManager({}, { failLoads: true });
      const result = await h.manager.openPreview(
        { kind: "web-url", url: "https://example.com/" },
        asOwnerWindow(makeOwnerWindow(1)),
      );
      expect(result).toMatchObject({ ok: false, reason: "navigation-failed" });
      expect(h.views().length).toBe(1);
    });

    it("navigate calls loadURL and emits a snapshot-updated preview", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      const result = await h.manager.navigate(previewId, "https://other.example/page");
      expect(result.ok).toBe(true);
      expect(view.webContents.loadURL).toHaveBeenCalledWith("https://other.example/page");
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "snapshot-updated",
          preview: expect.objectContaining({
            previewId,
            url: "https://other.example/page",
          }),
        }),
      );
    });

    it("navigate rejects invalid URLs and unknown previews", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];

      await expect(
        h.manager.navigate(previewId, "ftp://example.com/"),
      ).resolves.toMatchObject({ ok: false, reason: "invalid-url" });
      expect(view.webContents.loadURL).toHaveBeenCalledTimes(1);
      await expect(
        h.manager.navigate("missing", "https://x.example/"),
      ).resolves.toEqual({ ok: false, reason: "preview-not-found" });
    });

    it("control reload calls webContents.reload", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      const result = await h.manager.control(previewId, "reload");
      expect(result.ok).toBe(true);
      expect(view.webContents.reload).toHaveBeenCalled();
      expect(events).toContainEqual(
        expect.objectContaining({ type: "snapshot-updated" }),
      );
    });

    it("control back/forward use navigation history and fail without entries", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const history = h.views()[0].webContents.navigationHistory;

      // Fresh preview has no previous entry: back fails without touching history.
      const failed = await h.manager.control(previewId, "back");
      expect(failed).toMatchObject({ ok: false, reason: "navigation-failed" });
      expect(history.goBack).not.toHaveBeenCalled();

      history.entries = ["https://a.example/", "https://b.example/"];
      history.index = 1;
      const back = await h.manager.control(previewId, "back");
      expect(back.ok).toBe(true);
      expect(history.goBack).toHaveBeenCalled();

      history.entries = ["https://a.example/", "https://b.example/"];
      history.index = 0;
      const forward = await h.manager.control(previewId, "forward");
      expect(forward.ok).toBe(true);
      expect(history.goForward).toHaveBeenCalled();
    });

    it("snapshots reflect navigation history and the page title", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      view.webContents.navigationHistory.entries = ["https://a.example/", "https://b.example/"];
      view.webContents.navigationHistory.index = 1;
      view.webContents.title = "Page B";

      const result = await h.manager.control(previewId, "back");
      if (!result.ok) throw new Error("expected success");
      expect(result.preview.canGoBack).toBe(false);
      expect(result.preview.canGoForward).toBe(true);
      expect(result.preview.title).toBe("Page B");
      expect(result.preview.url).toBe("https://example.com/");
      expect(result.preview.loading).toBe(false);
      expect(result.preview).not.toHaveProperty("imageDataUrl");
      expect(result.preview).not.toHaveProperty("viewport");
    });

    it("setBounds forwards bounds to the view and validates the owner", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];

      view.setBounds.mockClear();
      const result = await h.manager.setBounds(
        previewId,
        asOwnerWindow(win),
        { x: 12, y: 34, width: 640, height: 480 },
      );
      expect(result).toEqual({ ok: true });
      expect(view.setBounds).toHaveBeenCalledWith({ x: 12, y: 34, width: 640, height: 480 });

      const other = makeOwnerWindow(99);
      const mismatched = await h.manager.setBounds(
        previewId,
        asOwnerWindow(other),
        { x: 0, y: 0, width: 1, height: 1 },
      );
      expect(mismatched).toEqual({
        ok: false,
        reason: "invalid-input",
        detail: "owner window mismatch",
      });
      expect(view.setBounds).toHaveBeenCalledTimes(1);
    });

    it("setActive forwards visibility and the element picker IPC", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];

      const active = await h.manager.setActive(
        previewId,
        asOwnerWindow(win),
        true,
        true,
      );
      expect(active).toEqual({ ok: true });
      expect(view.setVisible).toHaveBeenCalledWith(true);
      expect(view.webContents.send).toHaveBeenCalledWith("web-preview:set-picker", {
        enabled: true,
      });

      const idle = await h.manager.setActive(
        previewId,
        asOwnerWindow(win),
        false,
        false,
      );
      expect(idle).toEqual({ ok: true });
      expect(view.setVisible).toHaveBeenCalledWith(false);
      expect(view.webContents.send).toHaveBeenCalledWith("web-preview:set-picker", {
        enabled: false,
      });
    });

    it("close removes the view, detaches the debugger and emits closed", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      const closed = await h.manager.close(previewId);
      expect(closed).toEqual({ ok: true });
      expect(view.webContents.close).toHaveBeenCalled();
      expect(win.contentView.removeChildView).toHaveBeenCalledWith(view);
      expect(view.webContents.debugger.detach).toHaveBeenCalled();
      expect(events.at(-1)).toEqual({ type: "closed", previewId });
      await expect(h.manager.getDiagnostics(previewId)).resolves.toEqual({
        ok: false,
        reason: "preview-not-found",
      });
    });

    it("returns preview-not-found for unknown previews", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      await expect(
        h.manager.navigate("missing", "https://x.example/"),
      ).resolves.toEqual({ ok: false, reason: "preview-not-found" });
      await expect(h.manager.control("missing", "reload")).resolves.toEqual({
        ok: false,
        reason: "preview-not-found",
      });
      await expect(
        h.manager.setBounds("missing", asOwnerWindow(win), { x: 0, y: 0, width: 10, height: 10 }),
      ).resolves.toEqual({ ok: false, reason: "preview-not-found" });
      await expect(
        h.manager.setActive("missing", asOwnerWindow(win), true, false),
      ).resolves.toEqual({ ok: false, reason: "preview-not-found" });
      await expect(h.manager.getDiagnostics("missing")).resolves.toEqual({
        ok: false,
        reason: "preview-not-found",
      });
      await expect(h.manager.close("missing")).resolves.toEqual({
        ok: false,
        reason: "preview-not-found",
      });
    });
  });

  describe("fullscreen migration", () => {
    it("migrates the same view instance into the popup and back without reloading", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));
      const loadCalls = view.webContents.loadURL.mock.calls.length;

      const expanded = await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      expect(expanded).toEqual({ ok: true });
      const popup = h.popups()[0];
      expect(popup).toBeDefined();
      expect(h.popups().length).toBe(1);
      expect(win.contentView.children).not.toContain(view);
      expect(popup.contentView.children).toContain(view);
      expect(view.visible).toBe(true);
      expect(view.setBounds).toHaveBeenCalledWith(popup.bounds);
      // Same view, no reload: loadURL was only called by openPreview.
      expect(view.webContents.loadURL.mock.calls.length).toBe(loadCalls);
      expect(events).toContainEqual({
        type: "fullscreen-changed",
        previewId,
        fullscreen: true,
      });
      expect(events).not.toContainEqual(expect.objectContaining({ type: "closed" }));

      const collapsed = await h.manager.setFullscreen(previewId, asOwnerWindow(win), false);
      expect(collapsed).toEqual({ ok: true });
      expect(win.contentView.children).toContain(view);
      expect(popup.contentView.children).not.toContain(view);
      expect(popup.destroy).toHaveBeenCalledTimes(1);
      expect(view.webContents.loadURL.mock.calls.length).toBe(loadCalls);
      expect(events).toContainEqual({
        type: "fullscreen-changed",
        previewId,
        fullscreen: false,
      });
      expect(events).not.toContainEqual(expect.objectContaining({ type: "closed" }));
      // The preview is still open and docked.
      const nav = await h.manager.navigate(previewId, "https://other.example/");
      expect(nav.ok).toBe(true);
    });

    it("is idempotent for repeated true/false requests", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];

      expect(await h.manager.setFullscreen(previewId, asOwnerWindow(win), true)).toEqual({
        ok: true,
      });
      expect(h.popups().length).toBe(1);
      expect(await h.manager.setFullscreen(previewId, asOwnerWindow(win), true)).toEqual({
        ok: true,
      });
      expect(h.popups().length).toBe(1);
      expect(win.contentView.children).not.toContain(view);

      expect(await h.manager.setFullscreen(previewId, asOwnerWindow(win), false)).toEqual({
        ok: true,
      });
      expect(h.popups()[0].destroy).toHaveBeenCalledTimes(1);
      expect(await h.manager.setFullscreen(previewId, asOwnerWindow(win), false)).toEqual({
        ok: true,
      });
      expect(h.popups()[0].destroy).toHaveBeenCalledTimes(1);
      expect(win.contentView.children).toContain(view);
    });

    it("collapses automatically and broadcasts fullscreen-changed:false when the popup closes", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      const popup = h.popups()[0];
      popup.destroy();

      expect(win.contentView.children).toContain(view);
      expect(popup.contentView.children).not.toContain(view);
      expect(events).toContainEqual({
        type: "fullscreen-changed",
        previewId,
        fullscreen: false,
      });
      expect(events).not.toContainEqual(expect.objectContaining({ type: "closed" }));
      // The preview survives: it can navigate again from the owner window.
      const nav = await h.manager.navigate(previewId, "https://other.example/");
      expect(nav.ok).toBe(true);
    });

    it("rejects unknown previews and non-owner callers without creating a popup", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const other = makeOwnerWindow(99);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );

      await expect(
        h.manager.setFullscreen("missing", asOwnerWindow(win), true),
      ).resolves.toEqual({ ok: false, reason: "preview-not-found" });

      const mismatched = await h.manager.setFullscreen(
        previewId,
        asOwnerWindow(other),
        true,
      );
      expect(mismatched).toEqual({
        ok: false,
        reason: "invalid-input",
        detail: "owner window mismatch",
      });
      expect(h.popups().length).toBe(0);
    });

    it("routes setBounds/setActive to the current host window while fullscreen", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];

      await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      const popup = h.popups()[0];
      view.setBounds.mockClear();
      view.setVisible.mockClear();

      // The original owner is rejected while fullscreen.
      const rejectedBounds = await h.manager.setBounds(
        previewId,
        asOwnerWindow(win),
        { x: 0, y: 0, width: 100, height: 100 },
      );
      expect(rejectedBounds).toEqual({
        ok: false,
        reason: "invalid-input",
        detail: "owner window mismatch",
      });
      const rejectedActive = await h.manager.setActive(
        previewId,
        asOwnerWindow(win),
        true,
        true,
      );
      expect(rejectedActive).toEqual({
        ok: false,
        reason: "invalid-input",
        detail: "owner window mismatch",
      });
      expect(view.setBounds).not.toHaveBeenCalled();
      expect(view.setVisible).not.toHaveBeenCalled();

      // The popup window is accepted.
      const fromPopup = await h.manager.setBounds(
        previewId,
        popup as unknown as OwnerWindowArg,
        { x: 5, y: 6, width: 700, height: 500 },
      );
      expect(fromPopup).toEqual({ ok: true });
      expect(view.setBounds).toHaveBeenCalledWith({ x: 5, y: 6, width: 700, height: 500 });

      const activeFromPopup = await h.manager.setActive(
        previewId,
        popup as unknown as OwnerWindowArg,
        false,
        false,
      );
      expect(activeFromPopup).toEqual({ ok: true });
      expect(view.setVisible).toHaveBeenCalledWith(false);

      // After collapsing, the owner is accepted again.
      await h.manager.setFullscreen(previewId, popup as unknown as OwnerWindowArg, false);
      view.setBounds.mockClear();
      const docked = await h.manager.setBounds(
        previewId,
        asOwnerWindow(win),
        { x: 1, y: 2, width: 300, height: 200 },
      );
      expect(docked).toEqual({ ok: true });
      expect(view.setBounds).toHaveBeenCalledWith({ x: 1, y: 2, width: 300, height: 200 });
    });

    it("hides the view until the popup reports real content bounds", async () => {
      const h = makeManager({}, {}, { bounds: { x: 0, y: 0, width: 0, height: 0 } });
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];
      view.setBounds.mockClear();

      const result = await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      expect(result).toEqual({ ok: true });
      expect(view.visible).toBe(false);
      expect(view.setBounds).not.toHaveBeenCalled();
    });

    it("returns fullscreen-failed without a preview window factory", async () => {
      const h = makeManager({
        previewWindowFactory: undefined,
      });
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];

      const result = await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      expect(result).toMatchObject({ ok: false, reason: "fullscreen-failed" });
      expect(win.contentView.children).toContain(view);
      expect(h.popups().length).toBe(0);
    });

    it("restores the view and reports fullscreen-failed when the factory throws", async () => {
      const h = makeManager({
        previewWindowFactory: () => {
          throw new Error("boom");
        },
      });
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];

      const result = await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      expect(result).toMatchObject({
        ok: false,
        reason: "fullscreen-failed",
        detail: "boom",
      });
      expect(win.contentView.children).toContain(view);
      expect(h.popups().length).toBe(0);
    });

    it("close destroys the fullscreen popup and unsubscribes its listener", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const view = h.views()[0];

      await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      const popup = h.popups()[0];

      await h.manager.close(previewId);

      expect(popup.destroy).toHaveBeenCalledTimes(1);
      expect(popup.listenerCount("closed")).toBe(0);
      expect(win.contentView.children).not.toContain(view);
      expect(popup.contentView.children).not.toContain(view);
    });

    it("destroys the fullscreen popup when the owner window is destroyed", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      const popup = h.popups()[0];

      win.destroy();

      expect(popup.destroy).toHaveBeenCalledTimes(1);
      expect(popup.listenerCount("closed")).toBe(0);
      expect(closedIds(events)).toEqual([previewId]);
    });

    it("dispose destroys fullscreen popups", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(
        h,
        { kind: "web-url", url: "https://example.com/" },
        win,
      );
      await h.manager.setFullscreen(previewId, asOwnerWindow(win), true);
      const popup = h.popups()[0];

      await h.manager.dispose();

      expect(popup.destroy).toHaveBeenCalledTimes(1);
      expect(popup.listenerCount("closed")).toBe(0);
    });
  });

  describe("element picker", () => {
    it("validates the sender webContents and broadcasts element-picked", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      view.webContents.executeJavaScript.mockResolvedValue({
        found: true,
        pageUrl: "https://example.com/page",
        tagName: "BUTTON",
        text: "Submit",
        role: "button",
        name: "submit-btn",
        ariaLabel: null,
        selector: "#submit",
      });

      h.manager.handleElementPick(view.webContents.id, { previewId, x: 12, y: 34 });

      await vi.waitFor(() => {
        expect(events).toContainEqual(
          expect.objectContaining({ type: "element-picked", previewId }),
        );
      });
      expect(view.webContents.executeJavaScript).toHaveBeenCalledWith(
        expect.stringContaining("elementFromPoint(12, 34)"),
        true,
      );
      const picked = events.find(
        (event): event is Extract<WebPreviewEvent, { type: "element-picked" }> =>
          event.type === "element-picked",
      );
      expect(picked?.description).toEqual({
        selector: "#submit",
        tagName: "button",
        url: "https://example.com/page",
        text: expect.stringContaining("网页元素（https://example.com/page）"),
      });
      expect(picked?.description.text).toContain("选择器：#submit");
      expect(picked?.description.text).toContain("标签：button");
      expect(picked?.description.text).toContain("文本：Submit");
      expect(picked?.description.text).toContain("语义：button / submit-btn");
    });

    it("ignores picks from a different webContents", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      h.manager.handleElementPick(view.webContents.id + 100, { previewId, x: 1, y: 1 });

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(view.webContents.executeJavaScript).not.toHaveBeenCalled();
      expect(events).not.toContainEqual(
        expect.objectContaining({ type: "element-picked" }),
      );
    });

    it("logs executeJavaScript failures without broadcasting", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      view.webContents.executeJavaScript.mockRejectedValue(new Error("boom"));
      h.manager.handleElementPick(view.webContents.id, { previewId, x: 1, y: 1 });

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(view.webContents.executeJavaScript).toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
      expect(events).not.toContainEqual(
        expect.objectContaining({ type: "element-picked" }),
      );
    });
  });

  describe("diagnostics", () => {
    it("attaches the CDP debugger and records console errors", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      expect(view.webContents.debugger.attach).toHaveBeenCalledWith("1.3");
      expect(view.webContents.debugger.sendCommand).toHaveBeenCalledWith(
        "Network.enable",
      );

      view.webContents.emit("console-message", {
        level: "error",
        message: "boom",
        lineNumber: 4,
        sourceId: "https://example.com/app.js",
      });
      // Non-error console levels are ignored.
      view.webContents.emit("console-message", {
        level: "warning",
        message: "warn",
        lineNumber: 1,
        sourceId: "https://example.com/w.js",
      });

      const result = await h.manager.getDiagnostics(previewId);
      if (!result.ok) throw new Error("expected success");
      expect(result.consoleEntries).toEqual([
        {
          level: "error",
          text: "boom",
          url: "https://example.com/app.js",
          line: 5,
        },
      ]);
      expect(events).toContainEqual({
        type: "console",
        previewId,
        entry: {
          level: "error",
          text: "boom",
          url: "https://example.com/app.js",
          line: 5,
        },
      });
    });

    it("records network failures from debugger messages", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));
      const dbg = h.views()[0].webContents.debugger;

      dbg.emitMessage("Network.requestWillBeSent", {
        requestId: "r1",
        request: { method: "GET", url: "https://example.com/api" },
      });
      dbg.emitMessage("Network.loadingFailed", {
        requestId: "r1",
        errorText: "net::ERR_FAILED",
      });
      dbg.emitMessage("Network.responseReceived", {
        requestId: "r2",
        response: { url: "https://example.com/404", status: 404 },
      });
      dbg.emitMessage("Network.responseReceived", {
        requestId: "r3",
        response: { url: "https://example.com/ok", status: 200 },
      });

      const result = await h.manager.getDiagnostics(previewId);
      if (!result.ok) throw new Error("expected success");
      expect(result.networkFailures).toEqual([
        { method: "GET", url: "https://example.com/api", errorText: "net::ERR_FAILED" },
        { method: "", url: "https://example.com/404", status: 404 },
      ]);
      expect(events).toContainEqual({
        type: "network-failure",
        previewId,
        failure: { method: "", url: "https://example.com/404", status: 404 },
      });
    });

    it("keeps at most the 100 most recent console entries per preview", async () => {
      const h = makeManager();
      const win = makeOwnerWindow(1);
      const previewId = await openPreview(h, { kind: "web-url", url: "https://example.com/" }, win);
      const view = h.views()[0];

      for (let i = 0; i < 105; i += 1) {
        view.webContents.emit("console-message", {
          level: "error",
          message: `error-${i}`,
          lineNumber: 0,
          sourceId: "",
        });
      }

      const result = await h.manager.getDiagnostics(previewId);
      if (!result.ok) throw new Error("expected success");
      expect(result.consoleEntries.length).toBe(100);
      expect(result.consoleEntries[0]?.text).toBe("error-5");
      expect(result.consoleEntries.at(-1)?.text).toBe("error-104");
    });
  });

  describe("window cleanup and dispose", () => {
    it("removeWindowMappings closes only the previews of that window", async () => {
      const h = makeManager();
      const win1 = makeOwnerWindow(1);
      const win2 = makeOwnerWindow(2);
      const first = await openPreview(h, { kind: "web-url", url: "https://a.example/" }, win1);
      const second = await openPreview(h, { kind: "web-url", url: "https://b.example/" }, win1);
      const third = await openPreview(h, { kind: "web-url", url: "https://c.example/" }, win2);
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      await h.manager.removeWindowMappings(1);

      expect(closedIds(events)).toEqual([first, second].sort());
      await expect(
        h.manager.navigate(third, "https://x.example/"),
      ).resolves.toMatchObject({ ok: true });
      await expect(
        h.manager.navigate(first, "https://x.example/"),
      ).resolves.toEqual({ ok: false, reason: "preview-not-found" });
    });

    it("closes every preview when the owner window is destroyed", async () => {
      const h = makeManager();
      const win1 = makeOwnerWindow(1);
      const win2 = makeOwnerWindow(2);
      const first = await openPreview(h, { kind: "web-url", url: "https://a.example/" }, win1);
      const second = await openPreview(h, { kind: "web-url", url: "https://b.example/" }, win1);
      const third = await openPreview(h, { kind: "web-url", url: "https://c.example/" }, win2);
      const events: WebPreviewEvent[] = [];
      h.manager.onEvent((event) => events.push(event));

      win1.destroy();

      expect(closedIds(events)).toEqual([first, second].sort());
      await expect(
        h.manager.navigate(third, "https://x.example/"),
      ).resolves.toMatchObject({ ok: true });
      await expect(
        h.manager.navigate(first, "https://x.example/"),
      ).resolves.toEqual({ ok: false, reason: "preview-not-found" });
      // The window listener is unbound after the first fire; a second event is a no-op.
      win1.emit("destroyed");
      expect(closedIds(events)).toEqual([first, second].sort());
    });

    it("dispose closes the CDP connection and kills Chrome", async () => {
      const h = makeManager();
      await startManager(h);
      await openPreview(h, { kind: "web-url", url: "https://example.com/" }, makeOwnerWindow(1));

      await h.manager.dispose();

      expect(h.chrome.killed).not.toBeNull();
      expect(h.socket()?.closed).toBe(true);
      expect(h.manager.getStatus()).toEqual({ state: "not-started" });
    });
  });
});
