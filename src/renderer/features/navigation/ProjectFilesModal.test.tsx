// @vitest-environment jsdom

import { act, useState } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { createInitialEnvironmentPanelState } from "@renderer/features/environment/environment-panel-state";
import { useAttentionSessionsStore } from "./attention-sessions-store";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { ProjectFilesModal, type ProjectFilesModalState } from "./ProjectFilesModal";
import { ProjectRail } from "./ProjectRail";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const FILES = [
  "src/main/index.ts",
  "src/renderer/features/navigation/ProjectRail.tsx",
  "package.json",
  "docs/README.md",
];
const PROJECT_PATH = "/tmp/project-a";

function setControlValue(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(control, value);
  control.dispatchEvent(new Event("input", { bubbles: true }));
}

async function pressKey(target: Element, key: string) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

async function clickElement(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

/** Flush pending microtasks so resolved IPC promises' continuations run inside act. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

function searchInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(".file-search input");
  if (!input) throw new Error("search input not found");
  return input;
}

/** 依次点击展开目录链（顶层 → 深层），使嵌套文件/目录行可见（默认全部收起）。 */
async function expandFolders(names: string[]): Promise<void> {
  for (const name of names) {
    const row = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".file-row.folder"),
    ).find((el) => el.querySelector(".file-row-name")?.textContent === name);
    if (!row) throw new Error(`folder row not found: ${name}`);
    await clickElement(row);
  }
}

describe("ProjectFilesModal", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  const writeText = vi.fn().mockResolvedValue(undefined);

  type HarnessProps = {
    projectPath?: string;
    onOpenFile?: (filePath: string) => void;
    onClose?: () => void;
  };

  // 用可变的 props 状态容器模拟父组件缓存：query / expandedPaths 由外部组件持有，
  // 弹窗保持受控，父组件只负责缓存与转发（与 ProjectRail 的 filesModalCacheRef 等价）。
  function FilesModalHarness(props: HarnessProps) {
    const [query, setQuery] = useState("");
    const [expandedPaths, setExpandedPaths] = useState<string[]>([]);
    const state: ProjectFilesModalState = {
      files: FILES,
      query,
      expandedPaths,
      scrollTop: 0,
    };
    return (
      <ProjectFilesModal
        projectPath={props.projectPath ?? PROJECT_PATH}
        state={state}
        loadError={null}
        onQueryChange={setQuery}
        onToggleDirectory={(path) =>
          setExpandedPaths((prev) =>
            prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
          )
        }
        onScroll={() => {}}
        onOpenFile={props.onOpenFile ?? (() => {})}
        onClose={props.onClose ?? (() => {})}
      />
    );
  }

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    Object.assign(navigator, {
      clipboard: { writeText },
    });
    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
    });
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        listProjectFiles: vi.fn().mockResolvedValue({ ok: true, files: [] }),
        showProjectFileInFinder: vi.fn().mockResolvedValue({ ok: true }),
        statAttachments: vi.fn().mockResolvedValue({
          ok: true,
          stats: [
            {
              path: "/tmp/project-a/src/renderer/features/navigation/ProjectRail.tsx",
              basename: "ProjectRail.tsx",
              category: "text",
              sizeBytes: 100,
            },
          ],
        }),
        injectProjectFile: vi.fn().mockResolvedValue({ ok: true }),
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    writeText.mockReset();
    vi.restoreAllMocks();
  });

  async function renderModal(props: HarnessProps = {}) {
    await act(async () => {
      root.render(<FilesModalHarness {...props} />);
    });
  }

  function fileRow(basename: string): HTMLButtonElement {
    const row = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".file-row.file-entry"),
    ).find((el) => el.querySelector(".file-row-name")?.textContent === basename);
    if (!row) throw new Error(`file row not found: ${basename}`);
    return row;
  }

  function folderRow(name: string): HTMLButtonElement {
    const row = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".file-row.folder"),
    ).find((el) => el.querySelector(".file-row-name")?.textContent === name);
    if (!row) throw new Error(`folder row not found: ${name}`);
    return row;
  }

  function menuItems(): HTMLButtonElement[] {
    return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  }

  async function openFileMenu(row: HTMLButtonElement, coords = { x: 200, y: 200 }) {
    await act(async () => {
      row.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: coords.x,
          clientY: coords.y,
        }),
      );
    });
  }

  it("renders the tree with DIR badges, child counts, and file icon labels", async () => {
    await renderModal();

    // 默认全部收起：所有目录行都有 collapsed class（仅顶层目录可见）。
    expect(document.querySelectorAll(".tree-node.collapsed")).toHaveLength(6);

    // 依次展开全部目录，使嵌套行可见。
    await expandFolders(["src", "main", "renderer", "features", "navigation", "docs"]);
    expect(document.querySelectorAll(".tree-node.collapsed")).toHaveLength(0);

    const folders = Array.from(document.querySelectorAll<HTMLButtonElement>(".file-row.folder"));
    expect(folders).toHaveLength(6);
    // 目录行：DIR 徽标 + children 计数（src 有两个子目录 -> "2 项"）。
    const srcRow = folderRow("src");
    expect(srcRow.textContent).toContain("DIR");
    expect(srcRow.textContent).toContain("2 项");
    expect(folderRow("docs").textContent).toContain("1 项");
    expect(folderRow("navigation").textContent).toContain("1 项");

    // 文件行：图标 label（TS/MD/JSON）与 basename。
    const tsxRow = fileRow("ProjectRail.tsx");
    expect(tsxRow.querySelector(".file-icon")?.textContent).toBe("TSX");
    expect(tsxRow.textContent).toContain("src/renderer/features/navigation");
    const tsRow = fileRow("index.ts");
    expect(tsRow.querySelector(".file-icon")?.textContent).toBe("TS");
    const jsonRow = fileRow("package.json");
    expect(jsonRow.querySelector(".file-icon")?.textContent).toBe("JSON");
    // 根级文件没有父目录 meta。
    expect(jsonRow.querySelector(".file-row-meta")).toBeNull();
    const mdRow = fileRow("README.md");
    expect(mdRow.querySelector(".file-icon")?.textContent).toBe("MD");

    expect(document.querySelector(".file-count")?.textContent).toBe("4 个文件");
  });

  it("filters the tree with fuzzy search and auto-expands the matching parents", async () => {
    await renderModal();
    await act(async () => {
      setControlValue(searchInput(), "prail");
    });

    // 仅 ProjectRail.tsx 文件行可见。
    const fileRows = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".file-row.file-entry"),
    );
    expect(fileRows).toHaveLength(1);
    expect(fileRows[0].querySelector(".file-row-name")?.textContent).toBe("ProjectRail.tsx");

    // 父目录 src/renderer/features/navigation 全部可见且处于展开态。
    const folderNames = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".file-row.folder .file-row-name"),
    ).map((el) => el.textContent);
    expect(folderNames).toEqual(["src", "renderer", "features", "navigation"]);
    expect(document.querySelectorAll(".tree-node.collapsed")).toHaveLength(0);

    // 计数文案为匹配数。
    expect(document.querySelector(".file-count")?.textContent).toBe("1 个匹配文件");
  });

  it("shows the empty state when the search has no matches", async () => {
    await renderModal();
    await act(async () => {
      setControlValue(searchInput(), "zzzz");
    });

    const empty = document.querySelector<HTMLElement>(".file-tree-empty.show");
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toBe("没有找到匹配的项目文件");
    expect(document.querySelectorAll(".file-row.file-entry")).toHaveLength(0);
  });

  it("restores the full tree when the search is cleared", async () => {
    await renderModal();
    await act(async () => {
      setControlValue(searchInput(), "prail");
    });
    expect(document.querySelectorAll(".file-row.file-entry")).toHaveLength(1);

    await act(async () => {
      setControlValue(searchInput(), "");
    });
    expect(document.querySelectorAll(".file-row.file-entry")).toHaveLength(4);
    expect(document.querySelectorAll(".file-row.folder")).toHaveLength(6);
    expect(document.querySelector(".file-count")?.textContent).toBe("4 个文件");
  });

  it("opens a file with the full relative path on left-click", async () => {
    const onOpenFile = vi.fn();
    await renderModal({ onOpenFile });

    await clickElement(fileRow("package.json"));
    expect(onOpenFile).toHaveBeenLastCalledWith("package.json");

    // 展开 src → renderer → features → navigation 以显示嵌套文件行。
    await expandFolders(["src", "renderer", "features", "navigation"]);
    await clickElement(fileRow("ProjectRail.tsx"));
    expect(onOpenFile).toHaveBeenLastCalledWith(
      "src/renderer/features/navigation/ProjectRail.tsx",
    );
  });

  it("shows five ordered context-menu actions on right-click", async () => {
    await renderModal();
    await expandFolders(["src", "renderer", "features", "navigation"]);
    await openFileMenu(fileRow("ProjectRail.tsx"));

    const items = menuItems();
    expect(items).toHaveLength(5);
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "打开预览",
      "在Find打开",
      "注入当前会话",
      "复制文件",
      "复制路径",
    ]);
  });

  it("opens the file in Find from the context menu and closes the menu", async () => {
    await renderModal();
    await expandFolders(["src", "main"]);
    await openFileMenu(fileRow("index.ts"));

    await clickElement(menuItems()[1]);
    await flush();

    expect(window.codeWave.showProjectFileInFinder).toHaveBeenCalledWith({
      projectPath: "/tmp/project-a",
      filePath: "src/main/index.ts",
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("injects the file into the current session as an attachment chip from the context menu", async () => {
    // Reset composer draft to ensure clean state.
    useChatStore.setState({
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "" }],
        attachments: [],
        selection: { segmentId: "text-0", offset: 0 },
      },
    });

    await renderModal();
    await expandFolders(["src", "renderer", "features", "navigation"]);
    await openFileMenu(fileRow("ProjectRail.tsx"));

    await clickElement(menuItems()[2]);
    await flush();

    expect(window.codeWave.statAttachments).toHaveBeenCalledWith({
      paths: ["/tmp/project-a/src/renderer/features/navigation/ProjectRail.tsx"],
    });
    // The file should now appear as an attachment chip in the composer draft.
    const attachments = useChatStore.getState().composerDraft.attachments;
    expect(attachments).toHaveLength(1);
    expect(attachments[0].path).toBe(
      "/tmp/project-a/src/renderer/features/navigation/ProjectRail.tsx",
    );
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("copies the file basename to the clipboard", async () => {
    await renderModal();
    await expandFolders(["src", "renderer", "features", "navigation"]);
    await openFileMenu(fileRow("ProjectRail.tsx"));

    await clickElement(menuItems()[3]);
    await flush();

    expect(writeText).toHaveBeenCalledWith("ProjectRail.tsx");
  });

  it("copies the full path without a duplicate slash", async () => {
    await renderModal({ projectPath: "/tmp/project-a/" });
    await expandFolders(["src", "main"]);
    await openFileMenu(fileRow("index.ts"));

    await clickElement(menuItems()[4]);
    await flush();

    expect(writeText).toHaveBeenCalledWith("/tmp/project-a/src/main/index.ts");
  });

  it("closes the context menu on the first Escape and the modal on the second", async () => {
    const onClose = vi.fn();
    await renderModal({ onClose });
    await openFileMenu(fileRow("package.json"));

    await pressKey(document.body, "Escape");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await pressKey(document.body, "Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes the context menu on outside pointerdown", async () => {
    const onClose = vi.fn();
    await renderModal({ onClose });
    await openFileMenu(fileRow("package.json"));

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows an error notice when injection fails", async () => {
    (window.codeWave.statAttachments as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      reason: "missing-file",
    });
    await renderModal();
    await expandFolders(["src", "renderer", "features", "navigation"]);
    await openFileMenu(fileRow("ProjectRail.tsx"));

    await clickElement(menuItems()[2]);
    await flush();

    const notice = document.querySelector<HTMLElement>(".file-modal-notice");
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute("data-tone")).toBe("error");
    expect(notice?.textContent).toBe("注入失败");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("restores the tree scroll position after the modal is reopened", async () => {
    let reportedScrollTop: number | null = null;
    // 用外部状态模拟父组件缓存 scrollTop：卸载重挂后仍以缓存的 120 恢复。
    function ScrollHarness({ initialScrollTop }: { initialScrollTop: number }) {
      const [query, setQuery] = useState("");
      const [expandedPaths, setExpandedPaths] = useState<string[]>([]);
      const [scrollTop, setScrollTop] = useState(initialScrollTop);
      const state: ProjectFilesModalState = { files: FILES, query, expandedPaths, scrollTop };
      return (
        <ProjectFilesModal
          projectPath={PROJECT_PATH}
          state={state}
          loadError={null}
          onQueryChange={setQuery}
          onToggleDirectory={(path) =>
            setExpandedPaths((prev) =>
              prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
            )
          }
          onScroll={(value) => {
            reportedScrollTop = value;
            setScrollTop(value);
          }}
          onOpenFile={() => {}}
          onClose={() => {}}
        />
      );
    }

    await act(async () => {
      root.render(<ScrollHarness key="first" initialScrollTop={0} />);
    });
    let tree = document.querySelector<HTMLDivElement>(".file-tree");
    expect(tree).not.toBeNull();
    expect(tree?.scrollTop).toBe(0);

    // 通过 onScroll 回调上报滚动位置（模拟用户滚动到 120）。
    await act(async () => {
      tree!.scrollTop = 120;
      tree!.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    expect(reportedScrollTop).toBe(120);

    // 卸载重挂（模拟关闭重开）：files 仍非空、scrollTop=120 由父组件缓存恢复。
    await act(async () => {
      root.render(<ScrollHarness key="second" initialScrollTop={120} />);
    });
    tree = document.querySelector<HTMLDivElement>(".file-tree");
    expect(tree?.scrollTop).toBe(120);
  });

  it("clamps the context menu inside the viewport with an 8px gutter", async () => {
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 300 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 240 });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("ctx-menu")) {
          return {
            x: 0, y: 0, width: 220, height: 200, top: 0, left: 0, right: 220, bottom: 200,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      await renderModal();
      await expandFolders(["src", "renderer", "features", "navigation"]);
      await openFileMenu(fileRow("ProjectRail.tsx"), { x: 290, y: 230 });

      const menu = document.querySelector<HTMLElement>('[role="menu"]');
      expect(menu).not.toBeNull();
      // 数学正确值：left = min(290, 300-220-8) = 72；top = min(230, 240-200-8) = 32。
      const left = Number.parseFloat(menu!.style.left);
      const top = Number.parseFloat(menu!.style.top);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left).toBeLessThanOrEqual(300 - 220 - 8);
      expect(top).toBeGreaterThanOrEqual(8);
      expect(top).toBeLessThanOrEqual(240 - 200 - 8);
      expect(Math.abs(left - 72)).toBeLessThanOrEqual(1);
      expect(Math.abs(top - 32)).toBeLessThanOrEqual(1);
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalInnerWidth,
      });
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      });
    }
  });

  it("moves the context menu highlight with ArrowDown and activates with Enter", async () => {
    await renderModal();
    await expandFolders(["src", "main"]);
    await openFileMenu(fileRow("index.ts"));

    const menu = document.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    const items = menuItems();
    expect(items).toHaveLength(5);
    // 打开菜单时聚焦第一项。
    expect(document.activeElement).toBe(items[0]);

    await pressKey(menu!, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    expect(items[1].textContent).toContain("在Find打开");

    await pressKey(items[1], "Enter");
    await flush();

    expect(window.codeWave.showProjectFileInFinder).toHaveBeenCalledWith({
      projectPath: "/tmp/project-a",
      filePath: "src/main/index.ts",
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("shows a success notice when opening the file in Find succeeds", async () => {
    await renderModal();
    await expandFolders(["src", "main"]);
    await openFileMenu(fileRow("index.ts"));

    await clickElement(menuItems()[1]);
    await flush();

    const notice = document.querySelector<HTMLElement>(".file-modal-notice");
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute("data-tone")).toBe("success");
    expect(notice?.textContent).toBe("已在 Find 中打开");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("ProjectFilesModal integration (ProjectRail)", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useUiPreferencesStore.setState({ locale: "zh-CN", view: "chat", lastProjectId: undefined });
    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-0",
      runtimeState: "ready",
      appPhase: "ready",
      lastError: null,
      pendingApproval: null,
      recentProjects: [],
      restoreTargetSessionFile: null,
      activeModelLabel: "provider/model",
      modelDirectoryConfigured: true,
      suggestedPromptKeys: ["inspect", "nextStep", "reviewBranch"],
      messages: [],
      timeline: [{ kind: "message", id: "msg-0", role: "user", text: "hello", isStreaming: false }],
      selectedThinkingLevel: "medium",
      sessionList: Array.from({ length: 12 }, (_, index) => ({
        sessionId: `session-${index}`,
        sessionFile: `/tmp/project-a/session-${index}.jsonl`,
        updatedAt: `2026-07-02T${String(12 - index).padStart(2, "0")}:00:00.000Z`,
        createdAt: `2026-07-02T${String(10 - index).padStart(2, "0")}:00:00.000Z`,
        title: `Session ${index}`,
        titleSource: "first-user-message",
        isCurrent: index === 0,
      })),
      sessionListExpanded: false,
      sessionListLoading: false,
      sessionListError: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      environmentPanel: createInitialEnvironmentPanelState(),
      runtimeStatuses: {},
      sessionsById: {},
      activeSessionHandle: null,
    });
    useAttentionSessionsStore.setState({ bySessionId: {} });
    useInspectorStore.setState({ openFilePreview: vi.fn() });
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        startNewSession: vi.fn().mockResolvedValue({ ok: true }),
        startNewSessionWithMode: vi.fn().mockResolvedValue({ ok: true }),
        restoreProjectSession: vi.fn().mockResolvedValue({ ok: true, sessionFile: "/tmp/project-a/session-1.jsonl" }),
        setActiveRuntime: vi.fn().mockResolvedValue({ ok: true }),
        listRuntimeStatuses: vi.fn().mockResolvedValue([]),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        readSessionTranscript: vi.fn().mockResolvedValue({
          ok: true,
          messages: [],
        }),
        readSessionTranscriptEvents: vi.fn().mockResolvedValue({
          ok: true,
          events: [
            {
              projectId: "project-a",
              agentId: "default",
              sessionId: "session-1",
              event: { type: "text-delta", delta: "hello" },
            },
          ],
        }),
        renameSession: vi.fn().mockResolvedValue({ ok: true }),
        injectSession: vi.fn().mockResolvedValue({
          ok: true,
          summary: "injected summary",
          sessionTitle: "Session 1",
        }),
        listPendingIsolationRecords: vi.fn().mockResolvedValue({ ok: true, records: [] }),
        mergeIsolationRecords: vi.fn().mockResolvedValue({ ok: true, merged: [], state: "merged" as const }),
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          providers: [],
          activeModelRef: null,
          routing: { assignments: {} },
          isConfigured: false,
        }),
        listProjectFiles: vi.fn().mockResolvedValue({ ok: true, files: FILES }),
        showProjectFileInFinder: vi.fn().mockResolvedValue({ ok: true }),
        statAttachments: vi.fn().mockResolvedValue({
          ok: true,
          stats: [
            {
              path: "/tmp/project-a/package.json",
              basename: "package.json",
              category: "text",
              sizeBytes: 100,
            },
          ],
        }),
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function filesButton(): HTMLButtonElement {
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>(".nav-item")).find(
      (item) => item.textContent === "文件",
    );
    if (!button) throw new Error("files button not found");
    return button;
  }

  it("opens the modal from the sidebar Files button and lists the files once", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    const button = filesButton();
    expect(button.className).toContain("nav-item");
    expect(button.querySelector("svg")).not.toBeNull();

    await clickElement(button);

    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(window.codeWave.listProjectFiles).toHaveBeenCalledTimes(1);
    expect(window.codeWave.listProjectFiles).toHaveBeenCalledWith({
      projectPath: "/tmp/project-a",
    });

    await flush();
    expect(document.querySelectorAll(".file-row.file-entry")).toHaveLength(4);
  });

  it("keeps the cached file list and the search query when reopened", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    await clickElement(filesButton());
    await flush();
    await act(async () => {
      setControlValue(searchInput(), "prail");
    });
    expect(document.querySelectorAll(".file-row.file-entry")).toHaveLength(1);

    await clickElement(document.querySelector<HTMLButtonElement>(".file-modal-close")!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await clickElement(filesButton());
    expect(window.codeWave.listProjectFiles).toHaveBeenCalledTimes(1);
    expect(searchInput().value).toBe("prail");
  });

  it("previews the clicked file and closes the modal", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await clickElement(filesButton());
    await flush();
    await expandFolders(["src", "renderer", "features", "navigation"]);

    const row = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".file-row.file-entry"),
    ).find((el) => el.querySelector(".file-row-name")?.textContent === "ProjectRail.tsx");
    expect(row).not.toBeUndefined();
    await clickElement(row as HTMLButtonElement);

    expect(useInspectorStore.getState().openFilePreview).toHaveBeenCalledWith({
      projectPath: "/tmp/project-a",
      filePath: "src/renderer/features/navigation/ProjectRail.tsx",
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("focuses the search input when the modal opens", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    await clickElement(filesButton());
    // 弹窗挂载后延迟 80ms 自动聚焦搜索框。
    await act(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 120);
      await promise;
    });

    expect(document.activeElement).toBe(searchInput());
  });

  it("keeps a manually expanded directory expanded across reopen", async () => {
    function folderRow(name: string): HTMLButtonElement {
      const row = Array.from(
        document.querySelectorAll<HTMLButtonElement>(".file-row.folder"),
      ).find((el) => el.querySelector(".file-row-name")?.textContent === name);
      if (!row) throw new Error(`folder row not found: ${name}`);
      return row;
    }

    await act(async () => {
      root.render(<ProjectRail />);
    });
    await clickElement(filesButton());
    await flush();

    // 初始：默认全部收起，docs 有 collapsed。
    let docsNode = folderRow("docs").closest(".tree-node") as HTMLElement;
    expect(docsNode.classList.contains("collapsed")).toBe(true);

    // 手动展开 docs。
    await clickElement(folderRow("docs"));
    docsNode = folderRow("docs").closest(".tree-node") as HTMLElement;
    expect(docsNode.classList.contains("collapsed")).toBe(false);

    // 关闭再重开：展开状态保持，文件列表不重复加载。
    await clickElement(document.querySelector<HTMLButtonElement>(".file-modal-close")!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await clickElement(filesButton());

    docsNode = folderRow("docs").closest(".tree-node") as HTMLElement;
    expect(docsNode.classList.contains("collapsed")).toBe(false);
    expect(window.codeWave.listProjectFiles).toHaveBeenCalledTimes(1);
  });

  it("keeps per-project modal state isolated when switching projects", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    // 项目 A：输入 query 并关闭。
    await clickElement(filesButton());
    await flush();
    await act(async () => {
      setControlValue(searchInput(), "prail");
    });
    expect(searchInput().value).toBe("prail");
    await clickElement(document.querySelector<HTMLButtonElement>(".file-modal-close")!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // 切到项目 B：query 为空，按 B 的路径加载。
    await act(async () => {
      useChatStore.setState({ projectPath: "/tmp/project-b" });
      root.render(<ProjectRail />);
    });
    await clickElement(filesButton());
    expect(searchInput().value).toBe("");
    expect(window.codeWave.listProjectFiles).toHaveBeenCalledWith({
      projectPath: "/tmp/project-b",
    });
    await flush();
    expect(document.querySelectorAll(".file-row.file-entry")).toHaveLength(4);

    // 切回项目 A：query 恢复，A 不重复加载（总调用次数 = 项目数）。
    await clickElement(document.querySelector<HTMLButtonElement>(".file-modal-close")!);
    await act(async () => {
      useChatStore.setState({ projectPath: "/tmp/project-a" });
      root.render(<ProjectRail />);
    });
    await clickElement(filesButton());
    expect(searchInput().value).toBe("prail");
    expect(window.codeWave.listProjectFiles).toHaveBeenCalledTimes(2);
    expect(window.codeWave.listProjectFiles).toHaveBeenNthCalledWith(1, {
      projectPath: "/tmp/project-a",
    });
    expect(window.codeWave.listProjectFiles).toHaveBeenNthCalledWith(2, {
      projectPath: "/tmp/project-b",
    });
  });

  it("shows the load error state when listing project files fails", async () => {
    vi.mocked(window.codeWave.listProjectFiles).mockResolvedValue({
      ok: false,
      reason: "boom",
    });
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await clickElement(filesButton());
    await flush();

    const empty = document.querySelector<HTMLElement>(".file-tree-empty.show");
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toBe("文件列表加载失败");
  });
});
