import { create } from "zustand";
import type {
  CodeWaveApi,
  PreviewConsoleEntry,
  PreviewElementDescription,
  PreviewNetworkFailure,
  PreviewSnapshot,
  PreviewSource,
  ProjectGitDiff,
  WebPreviewEvent,
} from "@shared/contracts/ipc";
import {
  normalizeInspectorPath,
  inspectorFileTabId,
  filePreviewKind,
} from "./inspector-paths";

type AsyncProjectDiffState =
  | { status: "idle" }
  | { status: "loading"; requestId: number; projectPath: string }
  | { status: "ready"; projectPath: string; value: ProjectGitDiff }
  | { status: "error"; projectPath: string; reason: string; detail: string };

type InspectorFileTab = {
  id: string;
  projectPath: string;
  filePath: string;
  label: string;
  kind: "markdown" | "code";
  content:
    | { status: "loading"; requestId: number }
    | { status: "ready"; value: string; source: "event" | "disk" }
    | { status: "error"; reason: string; detail: string };
};

/**
 * Web Preview tab (HTML file or remote URL rendered in the shared preview
 * browser).  id is `web:${previewId}` once the main process assigns a
 * previewId; while the open request is in flight it is `web:pending:<n>` and
 * previewId is "".
 */
export type InspectorWebTab = {
  id: string;
  previewId: string;
  label: string;
  source: PreviewSource;
  projectPath: string | null;
  snapshot: PreviewSnapshot | null;
  status: "loading" | "ready" | "error" | "empty";
  errorReason?: string;
  elementPickerEnabled: boolean;
  /**
   * Whether the preview is detached into the standalone fullscreen window.
   * Driven exclusively by `fullscreen-changed` events from the main process.
   */
  isFullscreen: boolean;
  /**
   * One-shot result of the element picker (from the `element-picked` event).
   * Consumed by the WebPreview component, which acknowledges it via
   * acknowledgeElementPick; always null for new/pending tabs.
   */
  lastPickedElement: PreviewElementDescription | null;
  consoleEntries: PreviewConsoleEntry[];
  networkFailures: PreviewNetworkFailure[];
};

export type OpenFilePreviewInput = {
  projectPath: string;
  filePath: string;
  immediateContent?: string;
  immediateContentComplete?: boolean;
};

type InspectorState = {
  isOpen: boolean;
  projectPath: string | null;
  activeTabId: string;
  fileTabs: InspectorFileTab[];
  webTabs: InspectorWebTab[];
  diff: AsyncProjectDiffState;
  selectedDiffFilePath: string | null;
  selectedHunkIndex: number;
  navigationNotice: string | null;
  webFindRequest: { previewId: string; nonce: number } | null;
  webFindResult: {
    previewId: string;
    activeMatchOrdinal: number;
    matches: number;
  } | null;

  toggleInspector: () => void;
  openInspector: () => void;
  openGitDiff: (filePath?: string) => void;
  openFilePreview: (input: OpenFilePreviewInput) => void;
  closeFileTab: (tabId: string) => void;
  refreshFileTab: (tabId: string) => void;
  activateTab: (tabId: string) => void;
  loadProjectDiff: (projectPath: string) => Promise<void>;
  retryProjectDiff: () => void;
  refreshProjectDiff: () => void;
  resetForProject: (projectPath: string | null) => void;

  openLocalHtmlPreview: (input: { projectPath: string; filePath: string }) => void;
  closeWebTab: (tabId: string) => void;
  openWebPreview: (url: string) => void;
  submitWebTabAddress: (tabId: string, url: string) => void;
  openEmptyWebTab: () => void;
  navigateWebTab: (tabId: string, url: string) => Promise<void>;
  controlWebTab: (tabId: string, action: "back" | "forward" | "reload") => Promise<void>;
  setWebTabFullscreen: (tabId: string, fullscreen: boolean) => void;
  setElementPickerEnabled: (tabId: string, enabled: boolean) => void;
  acknowledgeElementPick: (tabId: string) => void;
};

let nextRequestId = 0;
let nextWebPendingId = 0;

// ---------------------------------------------------------------------------
// Web preview event subscription (lazy, module-level)
// ---------------------------------------------------------------------------

let subscribedCodeWave: CodeWaveApi | null = null;
let unsubscribeWebEvents: (() => void) | null = null;

function updateWebTab(
  previewId: string,
  update: (tab: InspectorWebTab) => Partial<InspectorWebTab>,
): void {
  const current = useInspectorStore.getState();
  const tab = current.webTabs.find((t) => t.previewId === previewId);
  if (!tab) return;
  useInspectorStore.setState({
    webTabs: current.webTabs.map((t) =>
      t.previewId === previewId ? { ...t, ...update(t) } : t,
    ),
  });
}

function handleWebPreviewEvent(event: WebPreviewEvent): void {
  if (event.type === "snapshot-updated") {
    const preview = event.preview;
    updateWebTab(preview.previewId, (tab) =>
      // Never resurrect a tab that was reported closed / failed.
      tab.status === "error"
        ? {}
        : {
            status: "ready",
            snapshot: preview,
            label: preview.title || tab.label,
          },
    );
    return;
  }
  if (event.type === "element-picked") {
    updateWebTab(event.previewId, () => ({
      lastPickedElement: event.description,
    }));
    return;
  }
  if (event.type === "console") {
    updateWebTab(event.previewId, (tab) => ({
      consoleEntries: [...tab.consoleEntries, event.entry].slice(-100),
    }));
    return;
  }
  if (event.type === "network-failure") {
    updateWebTab(event.previewId, (tab) => ({
      networkFailures: [...tab.networkFailures, event.failure].slice(-100),
    }));
    return;
  }
  if (event.type === "fullscreen-changed") {
    updateWebTab(event.previewId, () => ({ isFullscreen: event.fullscreen }));
    return;
  }
  if (event.type === "find-requested") {
    const nonce = (useInspectorStore.getState().webFindRequest?.nonce ?? 0) + 1;
    useInspectorStore.setState({
      webFindRequest: { previewId: event.previewId, nonce },
    });
    return;
  }
  if (event.type === "found-in-page") {
    useInspectorStore.setState({
      webFindResult: {
        previewId: event.previewId,
        activeMatchOrdinal: event.activeMatchOrdinal,
        matches: event.matches,
      },
    });
    return;
  }
  if (event.type === "closed") {
    updateWebTab(event.previewId, () => ({ status: "error", errorReason: "closed" }));
  }
}

/**
 * Attach the module-level event listener exactly once per codeWave instance.
 * window.codeWave is a stable singleton in production; tests replace it per
 * test, so identity comparison re-subscribes there without leaking handlers.
 */
function ensureWebPreviewEventsSubscribed(): void {
  const api = window.codeWave;
  if (subscribedCodeWave === api) return;
  if (unsubscribeWebEvents) {
    unsubscribeWebEvents();
    unsubscribeWebEvents = null;
  }
  subscribedCodeWave = api;
  if (typeof api.subscribeWebPreviewEvents !== "function") return;
  unsubscribeWebEvents = api.subscribeWebPreviewEvents(handleWebPreviewEvent);
}

type WebOpenOutcome =
  | { ok: true; preview: PreviewSnapshot }
  | { ok: false; reason: string };

/**
 * Fire the main-process open request for a pending web tab and settle it on
 * completion.  Shared by openWebPreview and submitWebTabAddress so both entry
 * points settle identically.
 */
function requestWebPreviewOpen(pendingId: string, url: string): void {
  window.codeWave
    .openWebPreview({ kind: "web-url", url })
    .then((result) => {
      settleWebTabOpen(pendingId, result);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      settleWebTabOpen(pendingId, { ok: false, reason: message });
    });
}

/**
 * Settle a pending web tab after openWebPreview resolves/rejects.  Guarded by
 * the pending id: if the tab was closed (or reset) while loading, the outcome
 * is ignored.
 */
function settleWebTabOpen(pendingId: string, outcome: WebOpenOutcome): void {
  const current = useInspectorStore.getState();
  const index = current.webTabs.findIndex((t) => t.id === pendingId);
  if (index === -1 || current.webTabs[index].status !== "loading") return;

  if (outcome.ok) {
    const preview = outcome.preview;
    const newId = `web:${preview.previewId}`;
    useInspectorStore.setState({
      webTabs: current.webTabs.map((t, i) =>
        i === index
          ? {
              ...t,
              id: newId,
              previewId: preview.previewId,
              status: "ready",
              snapshot: preview,
              label: preview.title || t.label,
            }
          : t,
      ),
      activeTabId: current.activeTabId === pendingId ? newId : current.activeTabId,
    });
  } else {
    useInspectorStore.setState({
      webTabs: current.webTabs.map((t, i) =>
        i === index ? { ...t, status: "error", errorReason: outcome.reason } : t,
      ),
    });
  }
}

/**
 * Re-read a file tab's text content from disk.  Marks the tab content
 * loading, then settles it against the latest snapshot guarded by the request
 * id and project path.  Referencing the store defined below is safe: this is
 * only invoked after the store has been created (openFilePreview /
 * refreshFileTab call sites).
 */
function readFileTabFromDisk(tabId: string, projectPath: string, filePath: string): void {
  const requestId = ++nextRequestId;
  useInspectorStore.setState((state) => ({
    fileTabs: state.fileTabs.map((t) =>
      t.id === tabId ? { ...t, content: { status: "loading", requestId } } : t,
    ),
  }));

  window.codeWave
    .readProjectTextFile({ projectPath, filePath })
    .then((result) => {
      const current = useInspectorStore.getState();

      // Guard: project path and request ID must still match
      if (
        current.projectPath !== projectPath ||
        !current.fileTabs.some((t) => t.id === tabId && t.content.status === "loading" && t.content.requestId === requestId)
      ) {
        return;
      }

      if (result.ok) {
        useInspectorStore.setState({
          fileTabs: current.fileTabs.map((t) =>
            t.id === tabId && t.content.status === "loading" && t.content.requestId === requestId
              ? { ...t, content: { status: "ready", value: result.content, source: "disk" } }
              : t,
          ),
        });
      } else {
        useInspectorStore.setState({
          fileTabs: current.fileTabs.map((t) =>
            t.id === tabId && t.content.status === "loading" && t.content.requestId === requestId
              ? { ...t, content: { status: "error", reason: result.reason, detail: result.detail } }
              : t,
          ),
        });
      }
    })
    .catch((error: unknown) => {
      const current = useInspectorStore.getState();
      if (
        current.projectPath !== projectPath ||
        !current.fileTabs.some((t) => t.id === tabId && t.content.status === "loading" && t.content.requestId === requestId)
      ) {
        return;
      }

      const message = error instanceof Error ? error.message : String(error);
      useInspectorStore.setState({
        fileTabs: current.fileTabs.map((t) =>
          t.id === tabId && t.content.status === "loading" && t.content.requestId === requestId
            ? { ...t, content: { status: "error", reason: "read-failed", detail: message } }
            : t,
        ),
      });
    });
}

export const useInspectorStore = create<InspectorState>()((set, get) => ({
  isOpen: false,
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

  toggleInspector: () => {
    set((state) => ({ isOpen: !state.isOpen }));
  },

  openInspector: () => {
    set({ isOpen: true });
  },

  openGitDiff: (filePath) => {
    get().openInspector();

    set({
      activeTabId: "git-diff",
      selectedDiffFilePath: filePath ?? null,
      selectedHunkIndex: 0,
    });
  },

  openFilePreview: (input) => {
    get().openInspector();

    const normalized = normalizeInspectorPath(input.projectPath, input.filePath);
    if (normalized === null) return;

    const kind = filePreviewKind(normalized);

    // HTML files render through the Web Preview browser, not as text.
    if (kind === "html") {
      get().openLocalHtmlPreview({
        projectPath: input.projectPath,
        filePath: normalized,
      });
      return;
    }

    const tabId = inspectorFileTabId(normalized);
    const state = get();

    // Deduplicate: if tab already exists, switch to it and refresh its content
    const existing = state.fileTabs.find((t) => t.id === tabId);
    if (existing) {
      get().activateTab(tabId);
      return;
    }

    const label = normalized.split("/").pop() ?? normalized;

    const tab: InspectorFileTab = {
      id: tabId,
      projectPath: input.projectPath,
      filePath: normalized,
      label,
      kind,
      content: { status: "loading", requestId: 0 },
    };

    // If we have immediate content that is complete, use it directly
    if (input.immediateContentComplete && input.immediateContent !== undefined) {
      tab.content = {
        status: "ready",
        value: input.immediateContent,
        source: "event",
      };
      set({
        fileTabs: [...state.fileTabs, tab],
        activeTabId: tabId,
      });
      return;
    }

    // Otherwise load from disk
    set({
      fileTabs: [...state.fileTabs, tab],
      activeTabId: tabId,
    });

    readFileTabFromDisk(tabId, input.projectPath, normalized);
  },

  closeFileTab: (tabId) => {
    set((state) => {
      const fileTabs = state.fileTabs.filter((t) => t.id !== tabId);
      let activeTabId = state.activeTabId;
      if (state.activeTabId === tabId) {
        activeTabId = "git-diff";
      }
      return { fileTabs, activeTabId };
    });
  },

  refreshFileTab: (tabId) => {
    const tab = get().fileTabs.find((t) => t.id === tabId);
    if (!tab) return;
    readFileTabFromDisk(tabId, tab.projectPath, tab.filePath);
  },

  activateTab: (tabId) => {
    set({ activeTabId: tabId });
    const state = get();
    if (state.fileTabs.some((t) => t.id === tabId)) {
      get().refreshFileTab(tabId);
      return;
    }
    const webTab = state.webTabs.find((t) => t.id === tabId);
    if (webTab && webTab.source.kind === "local-html" && webTab.previewId && webTab.status === "ready") {
      void get().controlWebTab(tabId, "reload");
    }
  },

  loadProjectDiff: async (projectPath) => {
    const requestId = ++nextRequestId;
    const capturedProjectPath = projectPath;

    set({
      diff: { status: "loading", requestId, projectPath: capturedProjectPath },
    });

    try {
      const result = await window.codeWave.getProjectGitDiff({ projectPath: capturedProjectPath });

      const current = get();
      if (current.diff.status !== "loading" || current.diff.requestId !== requestId || current.diff.projectPath !== capturedProjectPath) {
        return;
      }

      if (result.ok) {
        set({
          diff: {
            status: "ready",
            projectPath: capturedProjectPath,
            value: result.diff,
          },
        });
      } else {
        set({
          diff: {
            status: "error",
            projectPath: capturedProjectPath,
            reason: result.reason,
            detail: result.detail,
          },
        });
      }
    } catch (error: unknown) {
      const current = get();
      if (current.diff.status !== "loading" || current.diff.requestId !== requestId || current.diff.projectPath !== capturedProjectPath) {
        return;
      }

      const message = error instanceof Error ? error.message : String(error);
      set({
        diff: {
          status: "error",
          projectPath: capturedProjectPath,
          reason: "ipc-error",
          detail: message,
        },
      });
    }
  },

  retryProjectDiff: () => {
    const { diff } = get();
    if (diff.status === "error") {
      get().loadProjectDiff(diff.projectPath);
    }
  },

  refreshProjectDiff: () => {
    const { diff, projectPath } = get();
    if (
      diff.status === "ready" &&
      diff.projectPath === projectPath &&
      projectPath !== null
    ) {
      get().loadProjectDiff(projectPath);
    }
  },

  resetForProject: (projectPath) => {
    const state = get();
    for (const tab of state.webTabs) {
      if (tab.previewId) {
        if (tab.isFullscreen) {
          void window.codeWave
            .setWebPreviewFullscreen({ previewId: tab.previewId, fullscreen: false })
            .catch(() => {
              // Exiting fullscreen is best-effort on project switch.
            });
        }
        window.codeWave.closeWebPreview({ previewId: tab.previewId }).catch(() => {
          // Closing the preview browser is best-effort on project switch.
        });
      }
    }
    set({
      projectPath,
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
  },

  openLocalHtmlPreview: ({ projectPath, filePath }) => {
    get().openInspector();
    ensureWebPreviewEventsSubscribed();

    const normalized = normalizeInspectorPath(projectPath, filePath);
    if (normalized === null) return;

    const state = get();
    const existing = state.webTabs.find(
      (t) => t.source.kind === "local-html" && t.source.filePath === normalized,
    );
    if (existing) {
      get().activateTab(existing.id);
      return;
    }

    const pendingId = `web:pending:${++nextWebPendingId}`;
    const label = normalized.split("/").pop() ?? normalized;

    set({
      webTabs: [
        ...state.webTabs,
        {
          id: pendingId,
          previewId: "",
          label,
          source: { kind: "local-html", projectPath, filePath: normalized },
          projectPath,
          snapshot: null,
          status: "loading",
          elementPickerEnabled: false,
          isFullscreen: false,
          lastPickedElement: null,
          consoleEntries: [],
          networkFailures: [],
        },
      ],
      activeTabId: pendingId,
    });

    window.codeWave
      .openWebPreview({ kind: "local-html", projectPath, filePath: normalized })
      .then((result) => {
        settleWebTabOpen(pendingId, result);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        settleWebTabOpen(pendingId, { ok: false, reason: message });
      });
  },

  openWebPreview: (url) => {
    if (!/^https?:\/\//i.test(url)) return;
    get().openInspector();
    ensureWebPreviewEventsSubscribed();

    const state = get();
    const existing = state.webTabs.find(
      (t) => t.source.kind === "web-url" && t.source.url === url,
    );
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }

    const pendingId = `web:pending:${++nextWebPendingId}`;

    set({
      webTabs: [
        ...state.webTabs,
        {
          id: pendingId,
          previewId: "",
          label: url,
          source: { kind: "web-url", url },
          projectPath: null,
          snapshot: null,
          status: "loading",
          elementPickerEnabled: false,
          isFullscreen: false,
          lastPickedElement: null,
          consoleEntries: [],
          networkFailures: [],
        },
      ],
      activeTabId: pendingId,
    });

    requestWebPreviewOpen(pendingId, url);
  },

  openEmptyWebTab: () => {
    get().openInspector();

    const state = get();
    const existing = state.webTabs.find((t) => t.source.kind === "web-url");
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }

    ensureWebPreviewEventsSubscribed();
    const pendingId = `web:pending:${++nextWebPendingId}`;

    set({
      webTabs: [
        ...state.webTabs,
        {
          id: pendingId,
          previewId: "",
          label: "网页",
          source: { kind: "web-url", url: "" },
          projectPath: null,
          snapshot: null,
          status: "empty",
          elementPickerEnabled: false,
          isFullscreen: false,
          lastPickedElement: null,
          consoleEntries: [],
          networkFailures: [],
        },
      ],
      activeTabId: pendingId,
    });
  },

  submitWebTabAddress: (tabId, url) => {
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) return;

    const state = get();
    const tab = state.webTabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.previewId) {
      void get().navigateWebTab(tabId, trimmed);
      return;
    }

    set({
      webTabs: state.webTabs.map((t) =>
        t.id === tabId
          ? { ...t, source: { kind: "web-url", url: trimmed }, status: "loading" }
          : t,
      ),
    });
    requestWebPreviewOpen(tabId, trimmed);
  },

  closeWebTab: (tabId) => {
    const state = get();
    const tab = state.webTabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.isFullscreen && tab.previewId) {
      void window.codeWave
        .setWebPreviewFullscreen({ previewId: tab.previewId, fullscreen: false })
        .catch(() => {
          // Exiting fullscreen is best-effort before closing the preview.
        });
    }
    if (tab.previewId) {
      window.codeWave.closeWebPreview({ previewId: tab.previewId }).catch(() => {
        // Closing the preview browser is best-effort.
      });
    }
    set((current) => ({
      webTabs: current.webTabs.filter((t) => t.id !== tabId),
      activeTabId: current.activeTabId === tabId ? "git-diff" : current.activeTabId,
    }));
  },

  navigateWebTab: async (tabId, url) => {
    const state = get();
    const tab = state.webTabs.find((t) => t.id === tabId);
    if (!tab || !tab.previewId) return;
    const previewId = tab.previewId;
    try {
      const result = await window.codeWave.navigateWebPreview({ previewId, url });
      const current = get();
      const latest = current.webTabs.find((t) => t.id === tabId && t.previewId === previewId);
      if (!latest || !result.ok) return;
      set({
        webTabs: current.webTabs.map((t) =>
          t.id === tabId && t.previewId === previewId
            ? { ...t, snapshot: result.preview, status: "ready" }
            : t,
        ),
      });
    } catch {
      // Navigation failures leave the tab in its current state.
    }
  },

  controlWebTab: async (tabId, action) => {
    const state = get();
    const tab = state.webTabs.find((t) => t.id === tabId);
    if (!tab || !tab.previewId) return;
    const previewId = tab.previewId;
    try {
      const result = await window.codeWave.controlWebPreview({ previewId, action });
      const current = get();
      const latest = current.webTabs.find((t) => t.id === tabId && t.previewId === previewId);
      if (!latest || !result.ok) return;
      set({
        webTabs: current.webTabs.map((t) =>
          t.id === tabId && t.previewId === previewId
            ? { ...t, snapshot: result.preview }
            : t,
        ),
      });
    } catch {
      // Control failures leave the tab in its current state.
    }
  },

  setWebTabFullscreen: (tabId, fullscreen) => {
    const state = get();
    const tab = state.webTabs.find((t) => t.id === tabId);
    if (!tab || !tab.previewId) return;
    // No optimistic update: isFullscreen is driven exclusively by the
    // fullscreen-changed event broadcast by the main process.
    void window.codeWave
      .setWebPreviewFullscreen({ previewId: tab.previewId, fullscreen })
      .catch(() => {
        // Fullscreen changes are best-effort.
      });
  },

  setElementPickerEnabled: (tabId, enabled) => {
    set((state) => ({
      webTabs: state.webTabs.map((t) =>
        t.id === tabId ? { ...t, elementPickerEnabled: enabled } : t,
      ),
    }));
  },

  acknowledgeElementPick: (tabId) => {
    set((state) => ({
      webTabs: state.webTabs.map((t) =>
        t.id === tabId ? { ...t, lastPickedElement: null } : t,
      ),
    }));
  },
}));
