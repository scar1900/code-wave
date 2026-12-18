// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { useInspectorStore, type OpenFilePreviewInput } from "./inspector-store";
import type {
  OpenWebPreviewResult,
  PreviewNetworkFailure,
  PreviewSnapshot,
  ProjectGitDiff,
  WebPreviewEvent,
} from "@shared/contracts/ipc";

// Access the store's getState helper without React
const store = useInspectorStore;

function makeDiff(): ProjectGitDiff {
  return {
    branch: "main",
    files: [],
    additions: 0,
    deletions: 0,
  };
}

function makeSnapshot(
  previewId: string,
  url: string,
  extra: Partial<PreviewSnapshot> = {},
): PreviewSnapshot {
  return {
    previewId,
    url,
    title: url,
    canGoBack: false,
    canGoForward: false,
    loading: false,
    ...extra,
  };
}

function makeNetworkFailure(url: string): PreviewNetworkFailure {
  return { method: "GET", url, errorText: "net::ERR_FAILED" };
}

// Holds the listener registered via subscribeWebPreviewEvents for the current
// window.codeWave mock so tests can emit events.
let webEventsListener: ((event: WebPreviewEvent) => void) | null = null;

// Helper: create a deferred promise so we can control resolution order
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useInspectorStore", () => {
  // Reset module-level request ID counter between tests
  beforeEach(() => {
    webEventsListener = null;
    store.setState({
      isOpen: true,
      projectPath: null,
      activeTabId: "git-diff",
      fileTabs: [],
      webTabs: [],
      diff: { status: "idle" },
      selectedDiffFilePath: null,
      selectedHunkIndex: 0,
      navigationNotice: null,
      webFindRequest: null,
      webFindResult: null,
    });
    // Reset window.codeWave mocks using project convention
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getProjectGitDiff: vi.fn(),
        readProjectTextFile: vi.fn(),
        openWebPreview: vi.fn(),
        navigateWebPreview: vi.fn(),
        controlWebPreview: vi.fn(),
        setWebPreviewBounds: vi.fn(),
        setWebPreviewActive: vi.fn(),
        setWebPreviewFullscreen: vi.fn().mockResolvedValue({ ok: true }),
        getWebPreviewDiagnostics: vi.fn(),
        closeWebPreview: vi.fn().mockResolvedValue({ ok: true }),
        getPreviewBrowserStatus: vi.fn(),
        installPreviewMcpPreset: vi.fn(),
        subscribeWebPreviewEvents: vi.fn(
          (listener: (event: WebPreviewEvent) => void) => {
            webEventsListener = listener;
            return () => {
              webEventsListener = null;
            };
          },
        ),
      },
    });
  });

  describe("initial state", () => {
    it("has correct defaults", () => {
      const s = store.getState();
      expect(s.isOpen).toBe(true);
      expect(s.projectPath).toBeNull();
      expect(s.activeTabId).toBe("git-diff");
      expect(s.fileTabs).toEqual([]);
      expect(s.diff).toEqual({ status: "idle" });
      expect(s.selectedDiffFilePath).toBeNull();
      expect(s.selectedHunkIndex).toBe(0);
      expect(s.navigationNotice).toBeNull();
    });
  });

  describe("toggleInspector", () => {
    it("toggles isOpen while preserving tabs and other state", () => {
      // Add a tab first to verify it's preserved
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/a.ts",
        immediateContent: "hello",
        immediateContentComplete: true,
      });

      const tabsBefore = store.getState().fileTabs;
      expect(store.getState().isOpen).toBe(true);

      store.getState().toggleInspector();
      expect(store.getState().isOpen).toBe(false);
      expect(store.getState().fileTabs).toEqual(tabsBefore);

      store.getState().toggleInspector();
      expect(store.getState().isOpen).toBe(true);
      expect(store.getState().fileTabs).toEqual(tabsBefore);
    });
  });

  describe("openInspector", () => {
    it("sets isOpen to true", () => {
      store.getState().toggleInspector(); // close it
      expect(store.getState().isOpen).toBe(false);

      store.getState().openInspector();
      expect(store.getState().isOpen).toBe(true);
    });
  });

  describe("openGitDiff", () => {
    it("sets activeTab to git-diff and resets selectedHunkIndex", () => {
      store.setState({ selectedHunkIndex: 5, selectedDiffFilePath: "old/path.ts" });

      store.getState().openGitDiff();
      expect(store.getState().activeTabId).toBe("git-diff");
      expect(store.getState().selectedHunkIndex).toBe(0);
      expect(store.getState().selectedDiffFilePath).toBeNull();
    });

    it("sets selectedDiffFilePath when filePath is provided", () => {
      store.getState().openGitDiff("src/foo.ts");
      expect(store.getState().activeTabId).toBe("git-diff");
      expect(store.getState().selectedDiffFilePath).toBe("src/foo.ts");
      expect(store.getState().selectedHunkIndex).toBe(0);
    });
  });

  describe("openFilePreview", () => {
    it("creates a tab with immediate content when immediateContentComplete is true", () => {
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/a.ts",
        immediateContent: "console.log(1)",
        immediateContentComplete: true,
      });

      const s = store.getState();
      expect(s.fileTabs).toHaveLength(1);
      expect(s.fileTabs[0]).toMatchObject({
        id: "file:src/a.ts",
        filePath: "src/a.ts",
        label: "a.ts",
        kind: "code",
        content: {
          status: "ready",
          value: "console.log(1)",
          source: "event",
        },
      });
      expect(s.activeTabId).toBe("file:src/a.ts");
    });

    it("deduplicates tabs when same file is opened twice", async () => {
      const readSpy = window.codeWave.readProjectTextFile as ReturnType<typeof vi.fn>;
      readSpy.mockResolvedValue({ ok: true, content: "fresh" });
      store.setState({ projectPath: "/repo" });

      const input: OpenFilePreviewInput = {
        projectPath: "/repo",
        filePath: "/repo/src/b.ts",
        immediateContent: "content",
        immediateContentComplete: true,
      };

      store.getState().openFilePreview(input);
      store.getState().openFilePreview(input);

      expect(store.getState().fileTabs).toHaveLength(1);
      expect(store.getState().activeTabId).toBe("file:src/b.ts");

      // The dedup path re-reads the file from disk; flush the read microtask.
      await new Promise((r) => setTimeout(r, 0));

      expect(readSpy).toHaveBeenCalledWith({
        projectPath: "/repo",
        filePath: "src/b.ts",
      });
      expect(store.getState().fileTabs[0].content).toEqual({
        status: "ready",
        value: "fresh",
        source: "disk",
      });
    });

    it("returns early (no-op) when filePath normalizes to null", () => {
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/other-root/x.ts",
      });

      expect(store.getState().fileTabs).toHaveLength(0);
      expect(store.getState().activeTabId).toBe("git-diff");
    });
  });

  describe("closeFileTab", () => {
    it("removes the tab and falls back to git-diff when closing active tab", () => {
      // Create two tabs
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/a.ts",
        immediateContent: "a",
        immediateContentComplete: true,
      });
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/b.ts",
        immediateContent: "b",
        immediateContentComplete: true,
      });

      expect(store.getState().fileTabs).toHaveLength(2);
      expect(store.getState().activeTabId).toBe("file:src/b.ts");

      // Close the active tab
      store.getState().closeFileTab("file:src/b.ts");

      expect(store.getState().fileTabs).toHaveLength(1);
      expect(store.getState().fileTabs[0].id).toBe("file:src/a.ts");
      expect(store.getState().activeTabId).toBe("git-diff");
    });

    it("does not change activeTabId when closing a non-active tab", () => {
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/a.ts",
        immediateContent: "a",
        immediateContentComplete: true,
      });
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/b.ts",
        immediateContent: "b",
        immediateContentComplete: true,
      });

      // Active tab is file:src/b.ts; close file:src/a.ts
      store.getState().closeFileTab("file:src/a.ts");

      expect(store.getState().fileTabs).toHaveLength(1);
      expect(store.getState().fileTabs[0].id).toBe("file:src/b.ts");
      expect(store.getState().activeTabId).toBe("file:src/b.ts");
    });
  });

  describe("resetForProject", () => {
    it("clears tabs, diff, and navigation state", () => {
      // Set up some state
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/a.ts",
        immediateContent: "hello",
        immediateContentComplete: true,
      });
      store.setState({
        selectedHunkIndex: 3,
        navigationNotice: "Jumped to line 42",
        selectedDiffFilePath: "x.ts",
      });

      store.getState().resetForProject("/new-project");

      const s = store.getState();
      expect(s.projectPath).toBe("/new-project");
      expect(s.isOpen).toBe(true);  // resetForProject no longer manages isOpen; it keeps the beforeEach default
      expect(s.activeTabId).toBe("git-diff");
      expect(s.fileTabs).toEqual([]);
      expect(s.diff).toEqual({ status: "idle" });
      expect(s.selectedDiffFilePath).toBeNull();
      expect(s.selectedHunkIndex).toBe(0);
      expect(s.navigationNotice).toBeNull();
    });

    it("handles null projectPath", () => {
      store.getState().resetForProject(null);
      expect(store.getState().projectPath).toBeNull();
    });
  });

  describe("loadProjectDiff", () => {
    it("loads diff successfully and sets ready state", async () => {
      const diff = makeDiff();
      (window.codeWave.getProjectGitDiff as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: true,
        diff,
      });

      await store.getState().loadProjectDiff("/repo");

      const s = store.getState();
      expect(s.diff).toEqual({
        status: "ready",
        projectPath: "/repo",
        value: diff,
      });
    });

    it("sets error state on API failure", async () => {
      (window.codeWave.getProjectGitDiff as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: false,
        reason: "not-a-git-repository",
        detail: "no .git directory",
      });

      await store.getState().loadProjectDiff("/repo");

      const s = store.getState();
      expect(s.diff).toEqual({
        status: "error",
        projectPath: "/repo",
        reason: "not-a-git-repository",
        detail: "no .git directory",
      });
    });

    it("guards against stale requests: old diff does not overwrite new project", async () => {
      const diffOld = makeDiff();

      // Create a deferred for the first call
      const d1 = deferred<{ ok: true; diff: ProjectGitDiff }>();

      (window.codeWave.getProjectGitDiff as ReturnType<typeof vi.fn>)
        .mockReturnValueOnce(d1.promise)
        .mockResolvedValueOnce({ ok: true, diff: makeDiff() });

      // Start loading for project A (doesn't resolve yet)
      const loadPromise = store.getState().loadProjectDiff("/project-a");
      expect(store.getState().diff.status).toBe("loading");

      // Before it resolves, reset to project B
      store.getState().resetForProject("/project-b");
      expect(store.getState().diff).toEqual({ status: "idle" });

      // Now resolve the old request
      d1.resolve({ ok: true, diff: diffOld });
      await loadPromise;

      // The old request should NOT have updated state (still idle for project B)
      expect(store.getState().diff).toEqual({ status: "idle" });
    });

    it("sets error state on thrown exception", async () => {
      (window.codeWave.getProjectGitDiff as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("network down"),
      );

      await store.getState().loadProjectDiff("/repo");

      const s = store.getState();
      expect(s.diff).toMatchObject({
        status: "error",
        projectPath: "/repo",
        reason: "ipc-error",
        detail: "network down",
      });
    });
  });

  describe("retryProjectDiff", () => {
    it("reloads if diff is in error state", async () => {
      // Set error state first
      store.setState({
        projectPath: "/repo",
        diff: { status: "error", projectPath: "/repo", reason: "timeout", detail: "..." },
      });

      (window.codeWave.getProjectGitDiff as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: true,
        diff: makeDiff(),
      });

      store.getState().retryProjectDiff();

      // We need to wait for the async call started by retry
      await vi.waitFor(() => {
        expect(store.getState().diff.status).toBe("ready");
      });
    });

    it("does nothing if diff is not in error state", () => {
      const spy = vi.spyOn(window.codeWave, "getProjectGitDiff");

      // idle state — retry should be no-op
      store.setState({ projectPath: "/repo", diff: { status: "idle" } });
      store.getState().retryProjectDiff();
      expect(spy).not.toHaveBeenCalled();

      // ready state — retry should be no-op
      store.setState({
        projectPath: "/repo",
        diff: { status: "ready", projectPath: "/repo", value: makeDiff() },
      });
      store.getState().retryProjectDiff();
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe("refreshProjectDiff", () => {
    it("reloads when diff is ready and projectPath matches", async () => {
      store.setState({
        projectPath: "/repo",
        diff: { status: "ready", projectPath: "/repo", value: makeDiff() },
      });

      (window.codeWave.getProjectGitDiff as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: true,
        diff: makeDiff(),
      });

      store.getState().refreshProjectDiff();

      await vi.waitFor(() => {
        expect(window.codeWave.getProjectGitDiff).toHaveBeenCalledWith({
          projectPath: "/repo",
        });
      });
    });

    it("does nothing when diff is not ready", () => {
      const spy = vi.spyOn(window.codeWave, "getProjectGitDiff");

      store.setState({ projectPath: "/repo", diff: { status: "idle" } });
      store.getState().refreshProjectDiff();
      expect(spy).not.toHaveBeenCalled();

      store.setState({
        projectPath: "/repo",
        diff: { status: "error", projectPath: "/repo", reason: "x", detail: "y" },
      });
      store.getState().refreshProjectDiff();
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe("stale file-read guard", () => {
    it("old file read request cannot overwrite after tab was closed and reopened", async () => {
      // Create a deferred for the first read
      const d1 = deferred<{ ok: true; content: string }>();
      const readSpy = window.codeWave.readProjectTextFile as ReturnType<typeof vi.fn>;
      readSpy.mockReturnValueOnce(d1.promise);

      // Set project path so the guard works
      store.setState({ projectPath: "/repo" });

      // Open a file preview — this starts a disk read (since no immediateContentComplete)
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/a.ts",
      });

      expect(store.getState().fileTabs).toHaveLength(1);
      expect(store.getState().fileTabs[0].content.status).toBe("loading");

      // Close the tab before the read resolves
      store.getState().closeFileTab("file:src/a.ts");
      expect(store.getState().fileTabs).toHaveLength(0);

      // Now resolve the old request
      d1.resolve({ ok: true, content: "stale content" });

      // Allow microtasks to flush
      await new Promise((r) => setTimeout(r, 0));

      // Tab should still be gone — stale content should NOT have created a new tab
      expect(store.getState().fileTabs).toHaveLength(0);
    });
  });

  describe("activateTab", () => {
    it("re-reads a ready file tab from disk on activate", async () => {
      const readSpy = window.codeWave.readProjectTextFile as ReturnType<typeof vi.fn>;
      readSpy.mockResolvedValue({ ok: true, content: "new" });

      store.setState({ projectPath: "/repo" });
      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/src/a.ts",
        immediateContent: "old",
        immediateContentComplete: true,
      });

      expect(store.getState().fileTabs[0].content).toEqual({
        status: "ready",
        value: "old",
        source: "event",
      });

      store.getState().activateTab("file:src/a.ts");

      expect(store.getState().activeTabId).toBe("file:src/a.ts");
      // Content flips back to loading while the disk read is in flight.
      expect(store.getState().fileTabs[0].content).toMatchObject({
        status: "loading",
      });

      // Flush the read microtask, then the tab settles with the fresh content.
      await new Promise((r) => setTimeout(r, 0));

      expect(store.getState().fileTabs[0].content).toEqual({
        status: "ready",
        value: "new",
        source: "disk",
      });
    });

    it("does not call controlWebPreview when activating a pending local-html tab", () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      const d = deferred<{ ok: true; preview: PreviewSnapshot }>();
      openWebPreview.mockReturnValueOnce(d.promise);

      store.setState({ projectPath: "/repo" });
      store.getState().openLocalHtmlPreview({
        projectPath: "/repo",
        filePath: "/repo/index.html",
      });

      const pendingId = store.getState().webTabs[0].id;
      expect(pendingId).toMatch(/^web:pending:\d+$/);
      expect(store.getState().webTabs[0].status).toBe("loading");

      const controlSpy = window.codeWave.controlWebPreview as ReturnType<typeof vi.fn>;
      store.getState().activateTab(pendingId);

      expect(controlSpy).not.toHaveBeenCalled();
    });

    it("does not reload a remote web-url tab on activate", async () => {
      await openReadyTab("https://example.com", "p1");

      const controlSpy = window.codeWave.controlWebPreview as ReturnType<typeof vi.fn>;
      controlSpy.mockClear();

      store.getState().activateTab("web:p1");

      expect(controlSpy).not.toHaveBeenCalled();
    });
  });

  // Opens a web tab and waits until it settles to "ready".
  async function openReadyTab(
    url: string,
    previewId: string,
    extra: Partial<PreviewSnapshot> = {},
  ): Promise<void> {
    const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
    openWebPreview.mockResolvedValue({
      ok: true,
      preview: makeSnapshot(previewId, url, extra),
    });
    store.getState().openWebPreview(url);
    await vi.waitFor(() => {
      expect(store.getState().webTabs[0]?.status).toBe("ready");
    });
  }

  describe("openWebPreview", () => {
    it("creates a pending tab then settles to ready with snapshot", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "https://example.com"),
      });

      store.getState().openWebPreview("https://example.com");

      const pending = store.getState();
      expect(pending.webTabs).toHaveLength(1);
      expect(pending.webTabs[0].id).toMatch(/^web:pending:\d+$/);
      expect(pending.webTabs[0]).toMatchObject({
        previewId: "",
        label: "https://example.com",
        source: { kind: "web-url", url: "https://example.com" },
        projectPath: null,
        status: "loading",
        snapshot: null,
        elementPickerEnabled: false,
        isFullscreen: false,
        lastPickedElement: null,
        consoleEntries: [],
        networkFailures: [],
      });
      expect(pending.activeTabId).toBe(pending.webTabs[0].id);

      await vi.waitFor(() => {
        const tab = store.getState().webTabs[0];
        expect(tab.status).toBe("ready");
        expect(tab.id).toBe("web:p1");
        expect(tab.previewId).toBe("p1");
        expect(tab.snapshot).toEqual(makeSnapshot("p1", "https://example.com"));
      });
      expect(store.getState().activeTabId).toBe("web:p1");
    });

    it("deduplicates by URL: reopening the same URL only switches tabs", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "https://example.com"),
      });

      store.getState().openWebPreview("https://example.com");
      await vi.waitFor(() => expect(store.getState().webTabs[0].status).toBe("ready"));

      store.getState().openWebPreview("https://example.com");

      expect(store.getState().webTabs).toHaveLength(1);
      expect(store.getState().activeTabId).toBe("web:p1");
      expect(openWebPreview).toHaveBeenCalledTimes(1);
    });

    it("sets error state when the open request fails", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: false,
        reason: "browser-unavailable",
        detail: "no browser",
      });

      store.getState().openWebPreview("https://example.com");
      expect(store.getState().webTabs[0].status).toBe("loading");

      await vi.waitFor(() => {
        const tab = store.getState().webTabs[0];
        expect(tab.status).toBe("error");
        expect(tab.errorReason).toBe("browser-unavailable");
      });
    });

    it("sets error state when the open request throws", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockRejectedValue(new Error("network down"));

      store.getState().openWebPreview("https://example.com");

      await vi.waitFor(() => {
        const tab = store.getState().webTabs[0];
        expect(tab.status).toBe("error");
        expect(tab.errorReason).toBe("network down");
      });
    });

    it("ignores non-http(s) URLs", () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;

      store.getState().openWebPreview("file:///tmp/x.html");
      store.getState().openWebPreview("ftp://host/x");
      store.getState().openWebPreview("not a url");

      expect(store.getState().webTabs).toHaveLength(0);
      expect(store.getState().activeTabId).toBe("git-diff");
      expect(openWebPreview).not.toHaveBeenCalled();
    });
  });

  describe("openLocalHtmlPreview", () => {
    it("opens a local html file through the preview browser and uses snapshot title as label", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "file:///repo/index.html", { title: "My Page" }),
      });

      store.getState().openLocalHtmlPreview({
        projectPath: "/repo",
        filePath: "/repo/index.html",
      });

      expect(openWebPreview).toHaveBeenCalledWith({
        kind: "local-html",
        projectPath: "/repo",
        filePath: "index.html",
      });
      expect(store.getState().webTabs[0]).toMatchObject({
        source: { kind: "local-html", projectPath: "/repo", filePath: "index.html" },
        projectPath: "/repo",
        status: "loading",
      });

      await vi.waitFor(() => {
        const tab = store.getState().webTabs[0];
        expect(tab.status).toBe("ready");
        expect(tab.label).toBe("My Page");
      });
    });

    it("falls back to the file basename when the snapshot has no title", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "file:///repo/page.html", { title: "" }),
      });

      store.getState().openLocalHtmlPreview({
        projectPath: "/repo",
        filePath: "/repo/page.html",
      });

      await vi.waitFor(() => {
        const tab = store.getState().webTabs[0];
        expect(tab.status).toBe("ready");
        expect(tab.label).toBe("page.html");
      });
    });

    it("deduplicates by filePath", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "file:///repo/index.html"),
      });

      store.getState().openLocalHtmlPreview({
        projectPath: "/repo",
        filePath: "/repo/index.html",
      });
      await vi.waitFor(() => expect(store.getState().webTabs[0].status).toBe("ready"));

      const controlSpy = window.codeWave.controlWebPreview as ReturnType<typeof vi.fn>;
      controlSpy.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "file:///repo/index.html"),
      });

      store.getState().openLocalHtmlPreview({
        projectPath: "/repo",
        filePath: "index.html",
      });

      expect(store.getState().webTabs).toHaveLength(1);
      expect(store.getState().activeTabId).toBe("web:p1");
      expect(openWebPreview).toHaveBeenCalledTimes(1);
      expect(controlSpy).toHaveBeenCalledTimes(1);
      expect(controlSpy).toHaveBeenCalledWith({ previewId: "p1", action: "reload" });
    });

    it("ignores paths outside the project root", () => {
      store.getState().openLocalHtmlPreview({
        projectPath: "/repo",
        filePath: "/other-root/x.html",
      });

      expect(store.getState().webTabs).toHaveLength(0);
      expect(window.codeWave.openWebPreview).not.toHaveBeenCalled();
    });
  });

  describe("openFilePreview html routing", () => {
    it("routes html files to web tabs instead of file tabs", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "file:///repo/index.html"),
      });

      store.getState().openFilePreview({
        projectPath: "/repo",
        filePath: "/repo/index.html",
        immediateContent: "<h1>hi</h1>",
        immediateContentComplete: true,
      });

      expect(store.getState().fileTabs).toHaveLength(0);
      expect(store.getState().webTabs).toHaveLength(1);
      expect(openWebPreview).toHaveBeenCalledWith({
        kind: "local-html",
        projectPath: "/repo",
        filePath: "index.html",
      });

      await vi.waitFor(() => expect(store.getState().webTabs[0].status).toBe("ready"));
    });
  });

  describe("openEmptyWebTab", () => {
    it("creates an empty web tab, activates it, and opens the inspector", () => {
      store.getState().toggleInspector(); // close it first
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;

      store.getState().openEmptyWebTab();

      const s = store.getState();
      expect(s.isOpen).toBe(true);
      expect(s.webTabs).toHaveLength(1);
      const tab = s.webTabs[0];
      expect(tab.previewId).toBe("");
      expect(tab.label).toBe("网页");
      expect(tab.source).toEqual({ kind: "web-url", url: "" });
      expect(tab.status).toBe("empty");
      expect(tab.snapshot).toBeNull();
      expect(tab.projectPath).toBeNull();
      expect(tab.elementPickerEnabled).toBe(false);
      expect(tab.isFullscreen).toBe(false);
      expect(tab.lastPickedElement).toBeNull();
      expect(tab.consoleEntries).toEqual([]);
      expect(tab.networkFailures).toEqual([]);
      expect(tab.id).toMatch(/^web:pending:\d+$/);
      expect(s.activeTabId).toBe(tab.id);
      expect(openWebPreview).not.toHaveBeenCalled();
    });

    it("subscribes to web preview events on first empty tab", () => {
      store.getState().openEmptyWebTab();

      expect(window.codeWave.subscribeWebPreviewEvents).toHaveBeenCalled();
    });

    it("activates the existing web tab instead of creating another (singleton)", async () => {
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "https://a.com"),
      });
      store.getState().openWebPreview("https://a.com");
      await vi.waitFor(() => expect(store.getState().webTabs[0].status).toBe("ready"));

      store.getState().openEmptyWebTab();

      expect(store.getState().webTabs).toHaveLength(1);
      expect(store.getState().activeTabId).toBe("web:p1");
      expect(openWebPreview).toHaveBeenCalledTimes(1);
    });
  });

  describe("submitWebTabAddress", () => {
    it("rejects URLs without an http(s) scheme", () => {
      store.getState().openEmptyWebTab();
      const tabId = store.getState().webTabs[0].id;
      const openWebPreview = window.codeWave.openWebPreview as Mock;

      store.getState().submitWebTabAddress(tabId, "ftp://host/x");
      store.getState().submitWebTabAddress(tabId, "not a url");

      const tab = store.getState().webTabs[0];
      expect(tab.status).toBe("empty");
      expect(tab.source).toEqual({ kind: "web-url", url: "" });
      expect(tab.id).toBe(tabId);
      expect(openWebPreview).not.toHaveBeenCalled();
    });

    it("loads a URL from an empty tab via the open request path", async () => {
      store.getState().openEmptyWebTab();
      const tabId = store.getState().webTabs[0].id;
      const openWebPreview = window.codeWave.openWebPreview as Mock;
      openWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "https://example.com"),
      });

      store.getState().submitWebTabAddress(tabId, "  https://example.com  ");

      // Synchronous transition to loading with the trimmed URL before settle.
      const loading = store.getState().webTabs[0];
      expect(loading.status).toBe("loading");
      expect(loading.source).toEqual({ kind: "web-url", url: "https://example.com" });
      expect(loading.label).toBe("网页");
      expect(openWebPreview).toHaveBeenCalledWith({ kind: "web-url", url: "https://example.com" });

      await vi.waitFor(() => {
        const tab = store.getState().webTabs[0];
        expect(tab.status).toBe("ready");
        expect(tab.previewId).toBe("p1");
        expect(tab.id).toBe("web:p1");
      });
      expect(store.getState().activeTabId).toBe("web:p1");
    });

    it("settles to error and allows re-submitting after a failure", async () => {
      store.getState().openEmptyWebTab();
      const tabId = store.getState().webTabs[0].id;
      const openWebPreview = window.codeWave.openWebPreview as Mock;
      openWebPreview.mockResolvedValueOnce({
        ok: false,
        reason: "browser-unavailable",
        detail: "no browser",
      });

      store.getState().submitWebTabAddress(tabId, "https://example.com");
      await vi.waitFor(() => expect(store.getState().webTabs[0].status).toBe("error"));
      expect(store.getState().webTabs[0].errorReason).toBe("browser-unavailable");
      expect(store.getState().webTabs[0].previewId).toBe("");

      // Re-submit from the error tab goes through the open path again.
      openWebPreview.mockResolvedValueOnce({
        ok: true,
        preview: makeSnapshot("p2", "https://example.com"),
      });
      store.getState().submitWebTabAddress(tabId, "https://example.com");
      await vi.waitFor(() => {
        const tab = store.getState().webTabs[0];
        expect(tab.status).toBe("ready");
        expect(tab.id).toBe("web:p2");
      });
      expect(store.getState().activeTabId).toBe("web:p2");
    });

    it("delegates to navigateWebTab when the tab already has a previewId", async () => {
      await openReadyTab("https://a.com", "p1");
      const navigateWebPreview = window.codeWave.navigateWebPreview as Mock;
      navigateWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "https://a.com/next"),
      });
      const openWebPreview = window.codeWave.openWebPreview as Mock;
      openWebPreview.mockClear();

      store.getState().submitWebTabAddress("web:p1", "https://a.com/next");
      await vi.waitFor(() =>
        expect(navigateWebPreview).toHaveBeenCalledWith({ previewId: "p1", url: "https://a.com/next" }),
      );

      expect(openWebPreview).not.toHaveBeenCalled();
    });
  });

  describe("closeWebTab", () => {
    it("removes the tab, closes the browser, and falls back to git-diff when active", async () => {
      await openReadyTab("https://a.com", "p1");

      store.getState().closeWebTab("web:p1");

      expect(store.getState().webTabs).toHaveLength(0);
      expect(store.getState().activeTabId).toBe("git-diff");
      expect(window.codeWave.closeWebPreview).toHaveBeenCalledWith({ previewId: "p1" });
    });

    it("closing a pending tab skips closeWebPreview and ignores the late settle", async () => {
      const d = deferred<OpenWebPreviewResult>();
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockReturnValueOnce(d.promise);

      store.getState().openWebPreview("https://a.com");
      const pendingId = store.getState().webTabs[0].id;
      store.getState().closeWebTab(pendingId);

      expect(store.getState().webTabs).toHaveLength(0);
      expect(window.codeWave.closeWebPreview).not.toHaveBeenCalled();

      d.resolve({ ok: true, preview: makeSnapshot("p1", "https://a.com") });
      await d.promise;

      expect(store.getState().webTabs).toHaveLength(0);
    });
  });

  describe("navigateWebTab / controlWebTab", () => {
    it("navigateWebTab updates the snapshot on success", async () => {
      await openReadyTab("https://a.com", "p1");
      const navigateWebPreview = window.codeWave.navigateWebPreview as ReturnType<typeof vi.fn>;
      navigateWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "https://a.com/next"),
      });

      await store.getState().navigateWebTab("web:p1", "https://a.com/next");

      expect(navigateWebPreview).toHaveBeenCalledWith({
        previewId: "p1",
        url: "https://a.com/next",
      });
      expect(store.getState().webTabs[0].snapshot?.url).toBe("https://a.com/next");
    });

    it("controlWebTab reload updates the snapshot on success", async () => {
      await openReadyTab("https://a.com", "p1");
      const controlWebPreview = window.codeWave.controlWebPreview as ReturnType<typeof vi.fn>;
      controlWebPreview.mockResolvedValue({
        ok: true,
        preview: makeSnapshot("p1", "https://a.com", { title: "Reloaded" }),
      });

      await store.getState().controlWebTab("web:p1", "reload");

      expect(controlWebPreview).toHaveBeenCalledWith({
        previewId: "p1",
        action: "reload",
      });
      expect(store.getState().webTabs[0].snapshot?.title).toBe("Reloaded");
    });

    it("is a no-op on pending tabs without a previewId", async () => {
      const d = deferred<OpenWebPreviewResult>();
      const openWebPreview = window.codeWave.openWebPreview as ReturnType<typeof vi.fn>;
      openWebPreview.mockReturnValueOnce(d.promise);

      store.getState().openWebPreview("https://a.com");
      const pendingId = store.getState().webTabs[0].id;

      await store.getState().navigateWebTab(pendingId, "https://b.com");
      await store.getState().controlWebTab(pendingId, "reload");

      expect(window.codeWave.navigateWebPreview).not.toHaveBeenCalled();
      expect(window.codeWave.controlWebPreview).not.toHaveBeenCalled();

      d.resolve({ ok: true, preview: makeSnapshot("p1", "https://a.com") });
      await vi.waitFor(() => expect(store.getState().webTabs[0].status).toBe("ready"));
    });
  });

  describe("setElementPickerEnabled", () => {
    it("toggles the picker flag locally without IPC", async () => {
      await openReadyTab("https://a.com", "p1");

      store.getState().setElementPickerEnabled("web:p1", true);
      expect(store.getState().webTabs[0].elementPickerEnabled).toBe(true);

      store.getState().setElementPickerEnabled("web:p1", false);
      expect(store.getState().webTabs[0].elementPickerEnabled).toBe(false);

      expect(window.codeWave.setWebPreviewBounds).not.toHaveBeenCalled();
      expect(window.codeWave.setWebPreviewActive).not.toHaveBeenCalled();
    });
  });

  describe("web preview events", () => {
    it("records find events without closing the tab", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({ type: "find-requested", previewId: "p1" });
      webEventsListener?.({
        type: "found-in-page",
        previewId: "p1",
        activeMatchOrdinal: 2,
        matches: 4,
      });

      expect(store.getState().webTabs[0].status).toBe("ready");
      expect(store.getState().webFindRequest).toEqual({ previewId: "p1", nonce: 1 });
      expect(store.getState().webFindResult).toEqual({
        previewId: "p1",
        activeMatchOrdinal: 2,
        matches: 4,
      });
    });

    it("appends console entries to the matching tab", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({
        type: "console",
        previewId: "p1",
        entry: { level: "error", text: "boom" },
      });
      webEventsListener?.({
        type: "console",
        previewId: "p1",
        entry: { level: "exception", text: "second" },
      });

      expect(store.getState().webTabs[0].consoleEntries).toEqual([
        { level: "error", text: "boom" },
        { level: "exception", text: "second" },
      ]);
    });

    it("caps console entries at 100", async () => {
      await openReadyTab("https://a.com", "p1");

      for (let i = 0; i < 105; i++) {
        webEventsListener?.({
          type: "console",
          previewId: "p1",
          entry: { level: "error", text: `e${i}` },
        });
      }

      const entries = store.getState().webTabs[0].consoleEntries;
      expect(entries).toHaveLength(100);
      expect(entries[0].text).toBe("e5");
      expect(entries[99].text).toBe("e104");
    });

    it("appends network failures to the matching tab", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({
        type: "network-failure",
        previewId: "p1",
        failure: makeNetworkFailure("https://a.com/x.js"),
      });

      expect(store.getState().webTabs[0].networkFailures).toEqual([
        makeNetworkFailure("https://a.com/x.js"),
      ]);
    });

    it("marks the tab error with reason closed when the preview closes", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({ type: "closed", previewId: "p1" });

      const tab = store.getState().webTabs[0];
      expect(tab.status).toBe("error");
      expect(tab.errorReason).toBe("closed");
    });

    it("ignores events for unknown previewIds", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({ type: "closed", previewId: "ghost" });
      webEventsListener?.({
        type: "console",
        previewId: "ghost",
        entry: { level: "error", text: "x" },
      });

      const tab = store.getState().webTabs[0];
      expect(tab.status).toBe("ready");
      expect(tab.consoleEntries).toEqual([]);
    });

    it("applies snapshot-updated events directly to the matching tab", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({
        type: "snapshot-updated",
        preview: makeSnapshot("p1", "https://a.com/next", { title: "Next" }),
      });

      const tab = store.getState().webTabs[0];
      expect(tab.snapshot).toEqual(
        makeSnapshot("p1", "https://a.com/next", { title: "Next" }),
      );
      expect(tab.label).toBe("Next");
      expect(tab.status).toBe("ready");
    });

    it("does not resurrect a closed tab from a late snapshot-updated event", async () => {
      await openReadyTab("https://a.com", "p1");
      webEventsListener?.({ type: "closed", previewId: "p1" });
      expect(store.getState().webTabs[0].status).toBe("error");

      webEventsListener?.({
        type: "snapshot-updated",
        preview: makeSnapshot("p1", "https://a.com/late"),
      });

      const tab = store.getState().webTabs[0];
      expect(tab.status).toBe("error");
      expect(tab.snapshot?.url).toBe("https://a.com");
    });

    it("stores the picked element on the matching tab", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({
        type: "element-picked",
        previewId: "p1",
        description: {
          text: "Submit",
          selector: "button#submit",
          tagName: "button",
          url: "https://a.com",
        },
      });

      expect(store.getState().webTabs[0].lastPickedElement).toEqual({
        text: "Submit",
        selector: "button#submit",
        tagName: "button",
        url: "https://a.com",
      });
    });

    it("acknowledgeElementPick clears the picked element", async () => {
      await openReadyTab("https://a.com", "p1");
      webEventsListener?.({
        type: "element-picked",
        previewId: "p1",
        description: {
          text: "Submit",
          selector: "button#submit",
          tagName: "button",
          url: "https://a.com",
        },
      });
      expect(store.getState().webTabs[0].lastPickedElement).not.toBeNull();

      store.getState().acknowledgeElementPick("web:p1");

      expect(store.getState().webTabs[0].lastPickedElement).toBeNull();
    });

    it("ignores element-picked events for unknown previewIds", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({
        type: "element-picked",
        previewId: "ghost",
        description: { text: "X", selector: "#x", tagName: "div", url: "" },
      });

      expect(store.getState().webTabs[0].lastPickedElement).toBeNull();
    });
  });

  describe("setWebTabFullscreen", () => {
    it("requests fullscreen and updates isFullscreen only after the fullscreen-changed event", async () => {
      await openReadyTab("https://a.com", "p1");
      const setFs = window.codeWave.setWebPreviewFullscreen as Mock;

      store.getState().setWebTabFullscreen("web:p1", true);

      expect(setFs).toHaveBeenCalledWith({ previewId: "p1", fullscreen: true });
      // No optimistic update: state stays false until the event arrives.
      expect(store.getState().webTabs[0].isFullscreen).toBe(false);

      webEventsListener?.({ type: "fullscreen-changed", previewId: "p1", fullscreen: true });
      expect(store.getState().webTabs[0].isFullscreen).toBe(true);

      store.getState().setWebTabFullscreen("web:p1", false);
      expect(setFs).toHaveBeenLastCalledWith({ previewId: "p1", fullscreen: false });
      webEventsListener?.({ type: "fullscreen-changed", previewId: "p1", fullscreen: false });
      expect(store.getState().webTabs[0].isFullscreen).toBe(false);
    });

    it("is driven directly by fullscreen-changed events", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({ type: "fullscreen-changed", previewId: "p1", fullscreen: true });
      expect(store.getState().webTabs[0].isFullscreen).toBe(true);

      webEventsListener?.({ type: "fullscreen-changed", previewId: "p1", fullscreen: false });
      expect(store.getState().webTabs[0].isFullscreen).toBe(false);

      expect(window.codeWave.setWebPreviewFullscreen).not.toHaveBeenCalled();
    });

    it("ignores fullscreen-changed events for unknown previewIds", async () => {
      await openReadyTab("https://a.com", "p1");

      webEventsListener?.({ type: "fullscreen-changed", previewId: "ghost", fullscreen: true });

      expect(store.getState().webTabs[0].isFullscreen).toBe(false);
    });

    it("leaves state unchanged when the API rejects", async () => {
      await openReadyTab("https://a.com", "p1");
      const setFs = window.codeWave.setWebPreviewFullscreen as Mock;
      setFs.mockRejectedValue(new Error("boom"));

      store.getState().setWebTabFullscreen("web:p1", true);

      expect(setFs).toHaveBeenCalledWith({ previewId: "p1", fullscreen: true });
      // The rejection is swallowed by the store's catch; no optimistic update
      // happened either way, so the state is untouched.
      expect(store.getState().webTabs[0].isFullscreen).toBe(false);
    });

    it("is a no-op for tabs without a previewId", async () => {
      const d = deferred<OpenWebPreviewResult>();
      const openWebPreview = window.codeWave.openWebPreview as Mock;
      openWebPreview.mockReturnValueOnce(d.promise);

      store.getState().openWebPreview("https://a.com");
      const pendingId = store.getState().webTabs[0].id;

      store.getState().setWebTabFullscreen(pendingId, true);

      expect(window.codeWave.setWebPreviewFullscreen).not.toHaveBeenCalled();

      d.resolve({ ok: true, preview: makeSnapshot("p1", "https://a.com") });
      await vi.waitFor(() => expect(store.getState().webTabs[0].status).toBe("ready"));
    });
  });

  describe("fullscreen tabs on close and reset", () => {
    it("exits fullscreen before closing the preview when closing a fullscreen tab", async () => {
      await openReadyTab("https://a.com", "p1");
      webEventsListener?.({ type: "fullscreen-changed", previewId: "p1", fullscreen: true });
      expect(store.getState().webTabs[0].isFullscreen).toBe(true);

      store.getState().closeWebTab("web:p1");

      const setFs = window.codeWave.setWebPreviewFullscreen as Mock;
      const close = window.codeWave.closeWebPreview as Mock;
      expect(setFs).toHaveBeenCalledWith({ previewId: "p1", fullscreen: false });
      expect(close).toHaveBeenCalledWith({ previewId: "p1" });
      expect(setFs.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]);
      expect(store.getState().webTabs).toHaveLength(0);
    });

    it("closes a non-fullscreen tab without exiting fullscreen", async () => {
      await openReadyTab("https://a.com", "p1");

      store.getState().closeWebTab("web:p1");

      expect(window.codeWave.setWebPreviewFullscreen).not.toHaveBeenCalled();
      expect(window.codeWave.closeWebPreview).toHaveBeenCalledWith({ previewId: "p1" });
      expect(store.getState().webTabs).toHaveLength(0);
    });

    it("exits fullscreen before closing for fullscreen tabs on reset", async () => {
      await openReadyTab("https://a.com", "p1");
      await openReadyTab("https://b.com", "p2");
      webEventsListener?.({ type: "fullscreen-changed", previewId: "p1", fullscreen: true });

      store.getState().resetForProject("/next");

      const setFs = window.codeWave.setWebPreviewFullscreen as Mock;
      const close = window.codeWave.closeWebPreview as Mock;
      expect(setFs).toHaveBeenCalledTimes(1);
      expect(setFs).toHaveBeenCalledWith({ previewId: "p1", fullscreen: false });
      expect(close).toHaveBeenCalledWith({ previewId: "p1" });
      expect(close).toHaveBeenCalledWith({ previewId: "p2" });
      expect(setFs.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]);
      expect(store.getState().webTabs).toEqual([]);
    });
  });

  describe("resetForProject with web tabs", () => {
    it("closes every preview browser and clears webTabs", async () => {
      await openReadyTab("https://a.com", "p1");
      await openReadyTab("https://b.com", "p2");

      store.getState().resetForProject("/next");

      expect(store.getState().webTabs).toEqual([]);
      const closeWebPreview = window.codeWave.closeWebPreview as ReturnType<typeof vi.fn>;
      expect(closeWebPreview).toHaveBeenCalledWith({ previewId: "p1" });
      expect(closeWebPreview).toHaveBeenCalledWith({ previewId: "p2" });
    });
  });
});
