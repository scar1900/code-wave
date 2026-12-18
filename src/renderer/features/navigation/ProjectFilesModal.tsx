import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  ReactPortal,
} from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Copy, Eye, Folder, Link, Link2, Search, X } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import { countPathMatches, fileIconForPath, filterProjectFileTree } from "./project-files";
import { addAttachment } from "@renderer/features/chat/composer-state";
import { useChatStore } from "@renderer/features/chat/chat-store";
import type { ProjectFileNode } from "./project-files";

export type ProjectFilesModalState = {
  files: string[] | null; // null = 未加载/加载中
  query: string;
  expandedPaths: string[]; // 用户手动展开的目录相对路径（有序，去重）；默认空 = 全部收起
  scrollTop: number;
};

export type ProjectFilesModalProps = {
  projectPath: string;
  state: ProjectFilesModalState;
  loadError: string | null;
  onQueryChange: (query: string) => void;
  onToggleDirectory: (path: string) => void;
  onScroll: (scrollTop: number) => void;
  onOpenFile: (filePath: string) => void; // 左键或“打开预览”：调用方负责 openFilePreview + 关闭弹窗
  onClose: () => void;
};

const VIEWPORT_GUTTER = 8;
const NOTICE_TIMEOUT_MS = 2500;
const COPY_TIMEOUT_MS = 1200;

type FileCtxMenuState = { filePath: string; x: number; y: number };
type NoticeState = { tone: "success" | "error"; message: string };
type MenuAction = "preview" | "find" | "inject" | "copy" | "path";

function basenameOf(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  return slash >= 0 ? filePath.slice(slash + 1) : filePath;
}

/** 递归统计目录子树内文件数，仅供目录行 filesDirCount 展示。 */
function countFiles(nodes: ProjectFileNode[]): number {
  let count = 0;
  for (const node of nodes) {
    count += node.kind === "file" ? 1 : countFiles(node.children);
  }
  return count;
}


export function ProjectFilesModal(props: ProjectFilesModalProps): ReactPortal | null {
  const t = useT();
  const { projectPath, state, loadError, onQueryChange, onToggleDirectory, onScroll, onOpenFile, onClose } =
    props;

  const searchRef = useRef<HTMLInputElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const onOpenFileRef = useRef(onOpenFile);
  const [open, setOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<FileCtxMenuState | null>(null);
  const [menuCoords, setMenuCoords] = useState({ x: 0, y: 0 });
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const ctxMenuRef = useRef<FileCtxMenuState | null>(null);
  const scrollRestoredRef = useRef(false);

  // Keep the latest callbacks / menu state reachable from stable listeners.
  useEffect(() => {
    onCloseRef.current = onClose;
    onOpenFileRef.current = onOpenFile;
  });
  useEffect(() => {
    ctxMenuRef.current = ctxMenu;
  });

  // 本地查询状态：输入即时回显，不等待父组件重渲（修复受控输入每次击键经父级往返的卡顿）。
  const [localQuery, setLocalQuery] = useState(state.query);
  // 弹窗重开时用缓存的查询重置本地状态。
  useEffect(() => {
    setLocalQuery(state.query);
    // 仅挂载时同步一次；state.query 变化由本地输入驱动，不回灌。
  }, []);
  // 向父级的查询同步去抖：连续输入时合并，关闭/文件打开时经 flushQuerySync 立即冲刷。
  const querySyncTimerRef = useRef<number | null>(null);
  const pendingQueryRef = useRef<string | null>(null);
  const onQueryChangeRef = useRef(onQueryChange);
  useEffect(() => {
    onQueryChangeRef.current = onQueryChange;
  });
  function flushQuerySync() {
    if (querySyncTimerRef.current !== null) {
      window.clearTimeout(querySyncTimerRef.current);
      querySyncTimerRef.current = null;
    }
    if (pendingQueryRef.current !== null) {
      onQueryChangeRef.current(pendingQueryRef.current);
      pendingQueryRef.current = null;
    }
  }
  const flushQuerySyncRef = useRef(flushQuerySync);
  useEffect(() => {
    flushQuerySyncRef.current = flushQuerySync;
  });
  // 卸载（弹窗关闭）时冲刷，保证缓存拿到最终查询。
  useEffect(
    () => () => flushQuerySyncRef.current(),
    [],
  );
  function handleQueryInput(value: string) {
    setLocalQuery(value);
    pendingQueryRef.current = value;
    if (querySyncTimerRef.current !== null) window.clearTimeout(querySyncTimerRef.current);
    querySyncTimerRef.current = window.setTimeout(() => {
      querySyncTimerRef.current = null;
      flushQuerySync();
    }, 150);
  }

  const hasQuery = localQuery.trim().length > 0;
  const { tree, autoExpanded } = useMemo(
    () => filterProjectFileTree(localQuery, state.files ?? []),
    [localQuery, state.files],
  );
  const expandedSet = useMemo(() => new Set(state.expandedPaths), [state.expandedPaths]);
  const isExpanded = (path: string): boolean =>
    hasQuery ? autoExpanded.has(path) : expandedSet.has(path);
  const matchCount = useMemo(
    () => (hasQuery ? countPathMatches(localQuery, state.files ?? []) : 0),
    [hasQuery, localQuery, state.files],
  );

  // Play the backdrop/modal entrance transition once mounted.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setOpen(true));
    return () => window.cancelAnimationFrame(id);
  }, []);

  // Auto-focus the search input when the modal opens (delayed like the design).
  useEffect(() => {
    const id = window.setTimeout(() => searchRef.current?.focus(), 80);
    return () => window.clearTimeout(id);
  }, []);

  // Restore the previous scroll position once the tree content is available.
  useEffect(() => {
    if (scrollRestoredRef.current || state.files === null) return;
    const el = treeRef.current;
    if (el && state.scrollTop > 0) {
      el.scrollTop = state.scrollTop;
    }
    scrollRestoredRef.current = true;
  }, [state.files, state.scrollTop]);

  // Escape closes the context menu first, then the modal.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (ctxMenuRef.current) {
        setCtxMenu(null);
      } else {
        onCloseRef.current();
      }
    }
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  function showNotice(next: NoticeState, durationMs = NOTICE_TIMEOUT_MS) {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setNotice(next);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), durationMs);
  }

  function openFileMenu(event: ReactMouseEvent<HTMLButtonElement>, filePath: string) {
    event.preventDefault();
    const { clientX, clientY } = event;
    setMenuCoords({ x: clientX, y: clientY });
    setCtxMenu({ filePath, x: clientX, y: clientY });
  }

  // Clamp the context menu inside the viewport with an 8px gutter.
  useLayoutEffect(() => {
    if (!ctxMenu) return;
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const left = Math.max(
      VIEWPORT_GUTTER,
      Math.min(ctxMenu.x, window.innerWidth - rect.width - VIEWPORT_GUTTER),
    );
    const top = Math.max(
      VIEWPORT_GUTTER,
      Math.min(ctxMenu.y, window.innerHeight - rect.height - VIEWPORT_GUTTER),
    );
    setMenuCoords((previous) =>
      previous.x === left && previous.y === top ? previous : { x: left, y: top },
    );
  }, [ctxMenu]);

  // Focus the first item and dismiss on outside pointerdown / blur / resize / scroll.
  useEffect(() => {
    if (!ctxMenu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    function handlePointerDown(event: Event) {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && !menu.contains(event.target)) {
        setCtxMenu(null);
      }
    }
    function handleDismiss() {
      setCtxMenu(null);
    }
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("blur", handleDismiss);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("blur", handleDismiss);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, [ctxMenu]);

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setCtxMenu(null);
      return;
    }
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const activeIndex = items.findIndex((item) => item === document.activeElement);
      const nextIndex =
        activeIndex === -1
          ? direction === 1
            ? 0
            : items.length - 1
          : (activeIndex + direction + items.length) % items.length;
      items[nextIndex].focus();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement && items.includes(active)) {
        active.click();
      }
    }
  }

  async function handleMenuAction(action: MenuAction) {
    const menu = ctxMenu;
    if (!menu) return;
    setCtxMenu(null);
    const { filePath } = menu;

    if (action === "preview") {
      onOpenFileRef.current(filePath);
      return;
    }
    if (action === "copy" || action === "path") {
      const text = action === "copy" ? basenameOf(filePath) : `${projectPath.replace(/\/$/, "")}/${filePath}`;
      try {
        await navigator.clipboard.writeText(text);
        showNotice({ tone: "success", message: t("navigation.filesCopied") }, COPY_TIMEOUT_MS);
      } catch {
        showNotice({ tone: "error", message: t("navigation.filesCopyError") }, COPY_TIMEOUT_MS);
      }
      return;
    }
    if (action === "find") {
      const result = await window.codeWave.showProjectFileInFinder({ projectPath, filePath });
      showNotice(
        result.ok
          ? { tone: "success", message: t("navigation.filesFinderSuccess") }
          : { tone: "error", message: t("navigation.filesFinderError") },
      );
      return;
    }
    if (action === "inject") {
      // Inject = add the file as an attachment chip in the composer input bar,
      // identical to the @ mention flow so the user sees the referenced file.
      const fullPath = projectPath + "/" + filePath;
      const statResult = await window.codeWave.statAttachments({ paths: [fullPath] });
      if (!statResult.ok || statResult.stats.length === 0) {
        showNotice({ tone: "error", message: t("navigation.filesInjectError") });
        return;
      }
      const draft = useChatStore.getState().composerDraft;
      const updated = addAttachment(draft, statResult.stats[0]);
      useChatStore.getState().setComposerDraft(updated);
      showNotice({ tone: "success", message: t("navigation.filesInjectSuccess") });
    }
  }

  function renderNode(node: ProjectFileNode): ReactNode {
    if (node.kind === "directory") {
      const expanded = isExpanded(node.path);
      return (
        <div
          key={node.path}
          className={["tree-node", expanded ? "" : "collapsed"].filter(Boolean).join(" ")}
        >
          <button
            type="button"
            className="file-row folder"
            onClick={() => {
              // 搜索时目录由 autoExpanded 自动展开，不可手动折叠。
              if (!hasQuery) onToggleDirectory(node.path);
            }}
          >
            <ChevronRight size={14} className="folder-chevron" />
            <span className="file-icon folder" aria-hidden="true">
              DIR
            </span>
            <span className="file-row-name">{node.name}</span>
            <span className="file-row-meta">
              {t("navigation.filesDirCount", { count: countFiles(node.children) })}
            </span>
          </button>
          <div className="tree-children">{node.children.map(renderNode)}</div>
        </div>
      );
    }
    const icon = fileIconForPath(node.path);
    const slash = node.path.lastIndexOf("/");
    const parentPath = slash >= 0 ? node.path.slice(0, slash) : "";
    return (
      <button
        key={node.path}
        type="button"
        className="file-row file-entry"
        onClick={() => {
          flushQuerySync();
          onOpenFile(node.path);
        }}
        onContextMenu={(event) => openFileMenu(event, node.path)}
      >
        <span
          className={["file-icon", icon.className].filter(Boolean).join(" ")}
          aria-hidden="true"
        >
          {icon.label}
        </span>
        <span className="file-row-name">{node.name}</span>
        {parentPath ? <span className="file-row-meta">{parentPath}</span> : null}
      </button>
    );
  }

  const countText = hasQuery
    ? t("navigation.filesMatchCount", { count: matchCount })
    : t("navigation.filesCount", { count: state.files?.length ?? 0 });


  return createPortal(
    <div
      className={["file-modal-backdrop", open ? "open" : ""].filter(Boolean).join(" ")}
      aria-hidden={!open}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          flushQuerySync();
          onClose();
        }
      }}
    >
      <section className="file-modal" role="dialog" aria-modal="true" aria-labelledby="fileModalTitle">
        <header className="file-modal-head">
          <div className="file-modal-icon" aria-hidden="true">
            <Folder size={18} />
          </div>
          <div className="file-modal-title-wrap">
            <div className="file-modal-title" id="fileModalTitle">
              {t("navigation.filesModalTitle")}
            </div>
            <div className="file-modal-sub">{projectPath}</div>
          </div>
          <button
            type="button"
            className="file-modal-close"
            aria-label={t("navigation.filesModalCloseAria")}
            onClick={() => {
              flushQuerySync();
              onClose();
            }}
          >
            <X size={16} />
          </button>
        </header>

        <div className="file-modal-toolbar">
          <label className="file-search">
            <Search size={15} />
            <input
              ref={searchRef}
              type="search"
              aria-label={t("navigation.filesSearchPlaceholder")}
              placeholder={t("navigation.filesSearchPlaceholder")}
              autoComplete="off"
              value={localQuery}
              onChange={(event) => handleQueryInput(event.target.value)}
            />
          </label>
          <span className="file-count">{countText}</span>
        </div>

        {notice ? (
          <div className="file-modal-notice" data-tone={notice.tone} role="status">
            {notice.message}
          </div>
        ) : null}

        <div
          className="file-tree"
          ref={treeRef}
          onScroll={(event) => onScroll(event.currentTarget.scrollTop)}
        >
          {tree.map(renderNode)}
          {state.files === null && !loadError ? (
            <div className="file-tree-empty show">{t("navigation.filesLoading")}</div>
          ) : loadError ? (
            <div className="file-tree-empty show">{t("navigation.filesLoadError")}</div>
          ) : hasQuery && tree.length === 0 ? (
            <div className="file-tree-empty show">{t("navigation.filesEmpty")}</div>
          ) : null}
        </div>

        <footer className="file-modal-foot">
          <span>{t("navigation.filesFooterLeft")}</span>
          <span>·</span>
          <span>{t("navigation.filesFooterRight")}</span>
          <span style={{ marginLeft: "auto" }}>
            <kbd>Esc</kbd> {t("navigation.filesEsc")}
          </span>
        </footer>
      </section>

      {ctxMenu ? (
        <div
          ref={menuRef}
          className="ctx-menu file-ctx-menu"
          role="menu"
          style={{ left: menuCoords.x, top: menuCoords.y }}
          onKeyDown={handleMenuKeyDown}
        >
          <button
            type="button"
            role="menuitem"
            className="ctx-menu-item"
            onClick={() => void handleMenuAction("preview")}
          >
            <Eye size={14} />
            {t("navigation.filesMenuPreview")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-menu-item"
            onClick={() => void handleMenuAction("find")}
          >
            <Search size={14} />
            {t("navigation.filesMenuFind")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-menu-item"
            onClick={() => void handleMenuAction("inject")}
          >
            <Link2 size={14} />
            {t("navigation.filesMenuInject")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-menu-item"
            onClick={() => void handleMenuAction("copy")}
          >
            <Copy size={14} />
            {t("navigation.filesMenuCopy")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-menu-item"
            onClick={() => void handleMenuAction("path")}
          >
            <Link size={14} />
            {t("navigation.filesMenuPath")}
          </button>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
