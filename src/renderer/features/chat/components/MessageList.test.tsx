// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { MessageList } from "./MessageList";
import type { ChatMessage } from "@shared/types/chat";
import type { FileChangeTimelineItem } from "../conversation-timeline";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// Real action implementations, captured once so tests that stub them for
// routing assertions can restore them in beforeEach (zustand replaces the
// state object on every setState, so spies on getState() do not survive).
const realInspectorActions = {
  openInspector: useInspectorStore.getState().openInspector,
  openGitDiff: useInspectorStore.getState().openGitDiff,
  openFilePreview: useInspectorStore.getState().openFilePreview,
  openLocalHtmlPreview: useInspectorStore.getState().openLocalHtmlPreview,
  openWebPreview: useInspectorStore.getState().openWebPreview,
};

describe("MessageList auto-scroll", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
    });

    seedChatState([{ id: "assistant-1", role: "assistant", text: "hello" }]);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("keeps the latest streamed content in view", async () => {
    const messageList = await renderMessageList(root, container);
    const scrollState = configureScrollableList(messageList, {
      clientHeight: 300,
      scrollHeight: 480,
      scrollTop: 180,
    });
    scrollState.scrollHeight = 760;

    await act(async () => {
      useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: " world" });
    });

    expect(messageList.scrollTop).toBe(760);
  });

  it("does not jump to the bottom when the user scrolls up to inspect older content", async () => {
    const messageList = await renderMessageList(root, container);
    const scrollState = configureScrollableList(messageList, {
      clientHeight: 300,
      scrollHeight: 900,
      scrollTop: 600,
    });

    messageList.scrollTop = 240;
    messageList.dispatchEvent(new Event("scroll"));
    scrollState.scrollHeight = 980;

    await act(async () => {
      useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: " world" });
    });

    expect(messageList.scrollTop).toBe(240);
  });

  it("treats an underfilled first screen as being at the bottom and keeps following new output", async () => {
    seedChatState([]);

    await act(async () => {
      root.render(<MessageList />);
    });

    await act(async () => {
      useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: "hello" });
    });

    const messageList = container.querySelector(".timeline") as HTMLElement;
    expect(messageList).not.toBeNull();

    const scrollState = configureScrollableList(messageList, {
      clientHeight: 500,
      scrollHeight: 220,
      scrollTop: 0,
    });

    messageList.dispatchEvent(new Event("scroll"));
    scrollState.scrollHeight = 320;

    await act(async () => {
      useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: " world" });
    });

    expect(messageList.scrollTop).toBe(320);
  });

  it("returns null when timeline is empty", async () => {
    seedChatState([]);

    await act(async () => {
      root.render(<MessageList />);
    });

    expect(container.querySelector(".empty-state")).toBeNull();
    expect(container.querySelector(".timeline")).toBeNull();
  });
});

describe("MessageList file-change routing", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
    });

    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    Object.assign(window, {
      codeWave: {
        ...window.codeWave,
        checkIsFileIgnored: vi.fn().mockResolvedValue({ ok: true, isIgnored: false }),
      },
    });

    useInspectorStore.setState({
      isOpen: false,
      projectPath: null,
      activeTabId: "git-diff",
      fileTabs: [],
      diff: { status: "idle" },
      selectedDiffFilePath: null,
      selectedHunkIndex: 0,
      navigationNotice: null,
      openInspector: realInspectorActions.openInspector,
      openGitDiff: realInspectorActions.openGitDiff,
      openFilePreview: realInspectorActions.openFilePreview,
      openLocalHtmlPreview: realInspectorActions.openLocalHtmlPreview,
      openWebPreview: realInspectorActions.openWebPreview,
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("routes a deleted item straight to git diff without disk reads", async () => {
    const item = makeFileChangeItem({
      id: "fc-deleted",
      toolCallId: "call_del",
      toolName: "delete",
      operation: "deleted",
      filePath: "src/old.ts",
      after: "",
    });
    seedChatState([], { projectPath: PROJECT_PATH, fileChangeItems: [item] });

    await renderFileChangeGroup(root, container);

    await act(async () => {
      clickFileChangeRow(container, "src/old.ts").click();
    });

    const inspector = useInspectorStore.getState();
    expect(inspector.activeTabId).toBe("git-diff");
    expect(inspector.selectedDiffFilePath).toBe("src/old.ts");
    expect(inspector.fileTabs).toHaveLength(0);
    expect(window.codeWave.checkIsFileIgnored).not.toHaveBeenCalled();
  });

  it("opens the file preview when a modified item is gitignored", async () => {
    const checkIsFileIgnored = vi.fn().mockResolvedValue({ ok: true, isIgnored: true });
    Object.assign(window, { codeWave: { ...window.codeWave, checkIsFileIgnored } });
    const item = makeFileChangeItem({
      id: "fc-modified-ignored",
      toolCallId: "call_edit1",
      toolName: "edit",
      operation: "modified",
      filePath: "src/a.ts",
      after: "const a = 2;",
    });
    seedChatState([], { projectPath: PROJECT_PATH, fileChangeItems: [item] });

    await renderFileChangeGroup(root, container);

    await act(async () => {
      clickFileChangeRow(container, "src/a.ts").click();
    });

    const inspector = useInspectorStore.getState();
    expect(checkIsFileIgnored).toHaveBeenCalledWith({
      projectPath: PROJECT_PATH,
      filePath: "src/a.ts",
    });
    expect(inspector.activeTabId).toBe("file:src/a.ts");
    expect(inspector.fileTabs).toHaveLength(1);
    expect(inspector.fileTabs[0]).toMatchObject({
      id: "file:src/a.ts",
      filePath: "src/a.ts",
      content: { status: "ready", value: "const a = 2;", source: "event" },
    });
  });

  it("opens the git diff when a modified item is not gitignored", async () => {
    const item = makeFileChangeItem({
      id: "fc-modified",
      toolCallId: "call_edit2",
      toolName: "edit",
      operation: "modified",
      filePath: "src/a.ts",
      after: "const a = 2;",
    });
    seedChatState([], { projectPath: PROJECT_PATH, fileChangeItems: [item] });

    await renderFileChangeGroup(root, container);

    await act(async () => {
      clickFileChangeRow(container, "src/a.ts").click();
    });

    const inspector = useInspectorStore.getState();
    expect(inspector.activeTabId).toBe("git-diff");
    expect(inspector.selectedDiffFilePath).toBe("src/a.ts");
    expect(inspector.fileTabs).toHaveLength(0);
  });

  it("opens the file preview for an added item", async () => {
    const item = makeFileChangeItem({
      id: "fc-added",
      toolCallId: "call_write1",
      toolName: "write",
      operation: "added",
      filePath: "src/new.ts",
      after: "export const x = 1;",
    });
    seedChatState([], { projectPath: PROJECT_PATH, fileChangeItems: [item] });

    await renderFileChangeGroup(root, container);

    await act(async () => {
      clickFileChangeRow(container, "src/new.ts").click();
    });

    const inspector = useInspectorStore.getState();
    expect(window.codeWave.checkIsFileIgnored).not.toHaveBeenCalled();
    expect(inspector.activeTabId).toBe("file:src/new.ts");
    expect(inspector.fileTabs).toHaveLength(1);
    expect(inspector.fileTabs[0]).toMatchObject({
      id: "file:src/new.ts",
      filePath: "src/new.ts",
      content: { status: "ready", value: "export const x = 1;", source: "event" },
    });
  });

  it("opens the web preview for a completed html write instead of the file preview or git diff", async () => {
    const openLocalHtmlPreview = vi.fn();
    const openFilePreview = vi.fn();
    const openGitDiff = vi.fn();
    useInspectorStore.setState({ openLocalHtmlPreview, openFilePreview, openGitDiff });

    const item = makeFileChangeItem({
      id: "fc-html-write",
      toolCallId: "call_write_html",
      toolName: "write",
      operation: "added",
      filePath: "src/index.html",
      after: "<html><body>hello</body></html>",
    });
    seedChatState([], { projectPath: PROJECT_PATH, fileChangeItems: [item] });

    await renderFileChangeGroup(root, container);

    await act(async () => {
      clickFileChangeRow(container, "src/index.html").click();
    });

    expect(openLocalHtmlPreview).toHaveBeenCalledWith({
      projectPath: PROJECT_PATH,
      filePath: "src/index.html",
    });
    expect(openFilePreview).not.toHaveBeenCalled();
    expect(openGitDiff).not.toHaveBeenCalled();
    expect(window.codeWave.checkIsFileIgnored).not.toHaveBeenCalled();
  });

  it("opens the web preview for a completed html edit without checking gitignore", async () => {
    const openLocalHtmlPreview = vi.fn();
    const openFilePreview = vi.fn();
    const openGitDiff = vi.fn();
    useInspectorStore.setState({ openLocalHtmlPreview, openFilePreview, openGitDiff });

    const item = makeFileChangeItem({
      id: "fc-html-edit",
      toolCallId: "call_edit_html",
      toolName: "edit",
      operation: "modified",
      filePath: "src/pages.html",
      after: "<html><body>edited</body></html>",
    });
    seedChatState([], { projectPath: PROJECT_PATH, fileChangeItems: [item] });

    await renderFileChangeGroup(root, container);

    await act(async () => {
      clickFileChangeRow(container, "src/pages.html").click();
    });

    expect(openLocalHtmlPreview).toHaveBeenCalledWith({
      projectPath: PROJECT_PATH,
      filePath: "src/pages.html",
    });
    expect(window.codeWave.checkIsFileIgnored).not.toHaveBeenCalled();
    expect(openFilePreview).not.toHaveBeenCalled();
    expect(openGitDiff).not.toHaveBeenCalled();
  });

  it("routes a deleted html item to the git diff instead of the web preview", async () => {
    const openLocalHtmlPreview = vi.fn();
    useInspectorStore.setState({ openLocalHtmlPreview });

    const item = makeFileChangeItem({
      id: "fc-deleted-html",
      toolCallId: "call_del_html",
      toolName: "delete",
      operation: "deleted",
      filePath: "src/old.html",
      after: "",
    });
    seedChatState([], { projectPath: PROJECT_PATH, fileChangeItems: [item] });

    await renderFileChangeGroup(root, container);

    await act(async () => {
      clickFileChangeRow(container, "src/old.html").click();
    });

    const inspector = useInspectorStore.getState();
    expect(inspector.activeTabId).toBe("git-diff");
    expect(inspector.selectedDiffFilePath).toBe("src/old.html");
    expect(inspector.fileTabs).toHaveLength(0);
    expect(window.codeWave.checkIsFileIgnored).not.toHaveBeenCalled();
    expect(openLocalHtmlPreview).not.toHaveBeenCalled();
  });
});

async function renderMessageList(
  root: ReactDOM.Root,
  container: HTMLDivElement,
): Promise<HTMLElement> {
  await act(async () => {
    root.render(<MessageList />);
  });

  const messageList = container.querySelector(".timeline") as HTMLElement | null;
  expect(messageList).not.toBeNull();
  return messageList!;
}

function configureScrollableList(
  messageList: HTMLElement,
  input: { clientHeight: number; scrollHeight: number; scrollTop: number },
) {
  Object.defineProperty(messageList, "clientHeight", {
    configurable: true,
    value: input.clientHeight,
  });

  const state = { scrollHeight: input.scrollHeight };
  Object.defineProperty(messageList, "scrollHeight", {
    configurable: true,
    get: () => state.scrollHeight,
  });

  messageList.scrollTop = input.scrollTop;
  messageList.dispatchEvent(new Event("scroll"));
  return state;
}

function seedChatState(
  messages: ChatMessage[],
  options: { projectPath?: string | null; fileChangeItems?: FileChangeTimelineItem[] } = {},
) {
  const timeline = [
    ...messages.map((m) => ({
      kind: "message" as const,
      id: m.id,
      role: m.role,
      text: m.text,
      isStreaming: false,
    })),
    ...(options.fileChangeItems ?? []),
  ];

  useChatStore.setState({
    projectId: null,
    projectPath: options.projectPath ?? null,
    currentAgentId: "default",
    currentSessionId: null,
    runtimeState: "ready",
    appPhase: "ready",
    lastError: null,
    pendingApproval: null,
    recentProjects: [],
    restoreTargetSessionFile: null,
    activeModelLabel: null,
    modelDirectoryConfigured: false,
    suggestedPromptKeys: ["inspect", "nextStep", "reviewBranch"],
    timeline,
    messages,
    selectedThinkingLevel: "medium",
  });
}

const PROJECT_PATH = "/Users/demo/Projects/code-wave";

function makeFileChangeItem(
  overrides: Partial<FileChangeTimelineItem> = {},
): FileChangeTimelineItem {
  return {
    kind: "file-change",
    id: "fc1",
    toolCallId: "call_1",
    toolName: "edit",
    operation: "modified",
    filePath: "src/a.ts",
    before: "const a = 1;",
    after: "const a = 2;",
    isError: false,
    completed: true,
    restored: false,
    ...overrides,
  };
}

/** Renders MessageList and expands the collapsed file-change group. */
async function renderFileChangeGroup(root: ReactDOM.Root, container: HTMLDivElement) {
  await act(async () => {
    root.render(<MessageList />);
  });

  const header = container.querySelector(".file-change-group-header");
  expect(header).not.toBeNull();
  await act(async () => {
    header!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function clickFileChangeRow(container: HTMLDivElement, filePath: string): HTMLElement {
  const rows = Array.from(container.querySelectorAll<HTMLElement>(".file-change-row"));
  const row = rows.find((r) => r.querySelector(".file-change-path")?.textContent === filePath);
  expect(row).toBeDefined();
  return row!;
}
