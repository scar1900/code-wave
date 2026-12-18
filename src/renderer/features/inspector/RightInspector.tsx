import { useInspectorStore } from "./inspector-store";
import { GitDiffView } from "./GitDiffView";
import { FilePreview } from "./FilePreview";
import { FullscreenCollapseIcon, FullscreenExpandIcon, WebPreview } from "./WebPreview";
import { InspectorAddMenu } from "./InspectorAddMenu";
import { useT } from "@renderer/i18n/useT";
import { useCallback, useRef, useState } from "react";
import { ColumnResizeHandle } from "@renderer/features/navigation/ColumnResizeHandle";
import {
  RIGHT_INSPECTOR_MIN_WIDTH,
  applyRightInspectorDrag,
  readConversationMinWidth,
  rightInspectorMaxWidth,
  useSessionColumnLayout,
} from "@renderer/features/navigation/session-column-layout";
import { ContentFindBar } from "./ContentFindBar";
import { useInspectorFind } from "./use-inspector-find";

export function RightInspector() {
  const t = useT();
  const isOpen = useInspectorStore((s) => s.isOpen);
  const activeTabId = useInspectorStore((s) => s.activeTabId);
  const fileTabs = useInspectorStore((s) => s.fileTabs);
  const webTabs = useInspectorStore((s) => s.webTabs);
  const closeFileTab = useInspectorStore((s) => s.closeFileTab);
  const closeWebTab = useInspectorStore((s) => s.closeWebTab);
  const tabListRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const activeWebTab = webTabs.find((tab) => tab.id === activeTabId);
  const rightWidth = useSessionColumnLayout((s) => s.rightWidth);
  const leftOpen = useSessionColumnLayout((s) => s.leftOpen);
  const leftRenderedWidth = useSessionColumnLayout((s) => s.leftRenderedWidth);
  const conversationMinWidth = useSessionColumnLayout((s) => s.conversationMinWidth);
  const rightMax = rightInspectorMaxWidth(
    window.innerWidth,
    leftOpen ? leftRenderedWidth : 0,
    conversationMinWidth,
  );
  const webFindRequest = useInspectorStore((s) => s.webFindRequest);
  const webFindResult = useInspectorStore((s) => s.webFindResult);
  const scopeRef = useRef<HTMLDivElement>(null);
  const findKind: "document" | "web" | null = !isOpen
    ? null
    : activeTabId === "git-diff" || fileTabs.some((tab) => tab.id === activeTabId)
      ? "document"
      : activeWebTab && activeWebTab.previewId && !activeWebTab.isFullscreen
        ? "web"
        : null;
  const findPreviewId = findKind === "web" ? activeWebTab?.previewId ?? null : null;
  const requestNonce =
    findKind === "web" && webFindRequest && webFindRequest.previewId === findPreviewId
      ? webFindRequest.nonce
      : 0;
  const find = useInspectorFind({
    enabled: isOpen && findKind !== null,
    activeTabId,
    kind: findKind,
    previewId: findPreviewId,
    scopeRef,
    requestNonce,
    findResult: webFindResult,
  });
  const findAnnouncement = !find.query.trim() || find.matchCount < 0
    ? ""
    : find.matchCount === 0
      ? t("chat.inspector.findEmpty")
      : t("chat.inspector.findCount", {
          current: Math.max(1, find.ordinal),
          total: find.matchCount,
        });

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const tabs = tabListRef.current?.querySelectorAll<HTMLElement>(
        '[role="tab"]',
      );
      if (!tabs || tabs.length === 0) return;
      const current = Array.from(tabs).indexOf(
        document.activeElement as HTMLElement,
      );
      let next: number;
      if (e.key === "ArrowRight") {
        next = (current + 1) % tabs.length;
      } else if (e.key === "ArrowLeft") {
        next = (current - 1 + tabs.length) % tabs.length;
      } else {
        return;
      }
      e.preventDefault();
      tabs[next]?.focus();
    },
    [],
  );

  return (
    <>
    <aside
      id="project-inspector"
      className={isOpen ? "inspector" : "inspector hidden"}
      style={isOpen ? { width: rightWidth } : undefined}
      aria-hidden={!isOpen}
      aria-label="Inspector panel"
    >
      {isOpen ? (
        <ColumnResizeHandle
          edge="left"
          label={t("chat.inspector.resize")}
          valueNow={rightWidth}
          valueMin={RIGHT_INSPECTOR_MIN_WIDTH}
          valueMax={Math.max(RIGHT_INSPECTOR_MIN_WIDTH, rightMax)}
          onDragStart={() => {
            const layout = useSessionColumnLayout.getState();
            const measured = readConversationMinWidth();
            if (measured != null) layout.setConversationMinWidth(measured);
            layout.setRightResizing(true);
            return useSessionColumnLayout.getState().rightWidth;
          }}
          onDrag={(startWidth, deltaX) => {
            const layout = useSessionColumnLayout.getState();
            const left = layout.leftOpen ? layout.leftRenderedWidth : 0;
            layout.setRightWidth(
              applyRightInspectorDrag(
                startWidth - deltaX,
                window.innerWidth,
                left,
                layout.conversationMinWidth,
              ),
            );
            return "resize";
          }}
          onDragEnd={() => useSessionColumnLayout.getState().setRightResizing(false)}
        />
      ) : null}
      <div className="inspector-tabs">
        <div
          className="inspector-tabs-scroll"
          role="tablist"
          ref={tabListRef}
          onKeyDown={handleKeyDown}
        >
        <button
          role="tab"
          aria-selected={activeTabId === "git-diff"}
          aria-controls="inspector-panel-git-diff"
          className={`inspector-tab ${activeTabId === "git-diff" ? "active" : ""}`}
          onClick={() => useInspectorStore.getState().openGitDiff()}
          tabIndex={activeTabId === "git-diff" ? 0 : -1}
        >
          {t("chat.inspector.gitDiffTab")}
        </button>
        {fileTabs.map((tab) => (
          <div key={tab.id} className="inspector-tab-wrapper">
            <button
              role="tab"
              aria-selected={activeTabId === tab.id}
              aria-controls={`inspector-panel-${tab.id}`}
              className={`inspector-tab ${activeTabId === tab.id ? "active" : ""}`}
              onClick={() =>
                useInspectorStore.getState().activateTab(tab.id)
              }
              tabIndex={activeTabId === tab.id ? 0 : -1}
              title={tab.filePath}
            >
              {tab.label}
            </button>
            <button
              className="inspector-tab-close"
              aria-label={`Close ${tab.label}`}
              onClick={() => closeFileTab(tab.id)}
            />
          </div>
        ))}
        {webTabs.map((tab) => (
          <div key={tab.id} className="inspector-tab-wrapper">
            <button
              role="tab"
              aria-selected={activeTabId === tab.id}
              aria-controls={`inspector-panel-${tab.id}`}
              className={`inspector-tab inspector-tab-web ${activeTabId === tab.id ? "active" : ""}`}
              onClick={() =>
                useInspectorStore.getState().activateTab(tab.id)
              }
              tabIndex={activeTabId === tab.id ? 0 : -1}
              title={tab.label}
            >
              {tab.label}
            </button>
            <button
              className="inspector-tab-close"
              aria-label={`Close ${tab.label}`}
              onClick={() => closeWebTab(tab.id)}
            />
          </div>
        ))}
        </div>
        <span className="inspector-tabs-spacer" />
        <button
          ref={addBtnRef}
          type="button"
          className="inspector-add-btn"
          aria-label={t("chat.inspector.addPage")}
          title={t("chat.inspector.addPage")}
          aria-haspopup="menu"
          aria-expanded={addMenuOpen}
          onClick={() => setAddMenuOpen((open) => !open)}
        >
          <svg viewBox="0 0 24 24"><path fill="currentColor" d="M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z"/></svg>
        </button>
        {activeWebTab && (
          <button
            type="button"
            className={`inspector-fullscreen-button${activeWebTab.isFullscreen ? " active" : ""}`}
            aria-pressed={activeWebTab.isFullscreen}
            title={
              activeWebTab.isFullscreen
                ? t("chat.inspector.webExitFullscreen")
                : t("chat.inspector.webFullscreen")
            }
            aria-label={
              activeWebTab.isFullscreen
                ? t("chat.inspector.webExitFullscreen")
                : t("chat.inspector.webFullscreen")
            }
            disabled={activeWebTab.status !== "ready" || !activeWebTab.previewId}
            onClick={() =>
              useInspectorStore
                .getState()
                .setWebTabFullscreen(activeWebTab.id, !activeWebTab.isFullscreen)
            }
          >
            {activeWebTab.isFullscreen ? <FullscreenCollapseIcon /> : <FullscreenExpandIcon />}
          </button>
        )}
      </div>
      <div className="inspector-body">
        {find.open ? (
          <div className="inspector-find-row">
            <ContentFindBar
              query={find.query}
              focusNonce={find.focusNonce}
              announcement={findAnnouncement}
              placeholder={t("chat.inspector.findPlaceholder")}
              closeLabel={t("chat.inspector.findClose")}
              onQueryChange={find.onQueryChange}
              onCycle={find.onCycle}
              onClose={find.onClose}
            />
          </div>
        ) : null}
        <div className="inspector-find-scope" ref={scopeRef}>
          {activeTabId === "git-diff" ? (
            <div id="inspector-panel-git-diff" role="tabpanel" className="inspector-tabpanel">
              <GitDiffView />
            </div>
          ) : (
            <>
              {fileTabs
                .filter((tab) => tab.id === activeTabId)
                .map((tab) => (
                  <div
                    key={tab.id}
                    id={`inspector-panel-${tab.id}`}
                    role="tabpanel"
                    className="inspector-tabpanel"
                  >
                    <FilePreview
                      tab={tab}
                      onRetry={() => {
                        useInspectorStore.getState().openFilePreview({
                          projectPath: tab.projectPath,
                          filePath: tab.filePath,
                        });
                      }}
                    />
                  </div>
                ))}
              {webTabs
                .filter((tab) => tab.id === activeTabId)
                .map((tab) => (
                  <div
                    key={tab.id}
                    id={`inspector-panel-${tab.id}`}
                    role="tabpanel"
                    className="inspector-tabpanel"
                  >
                    <WebPreview tab={tab} isVisible={isOpen} />
                  </div>
                ))}
            </>
          )}
        </div>
      </div>
    </aside>
    {addMenuOpen && (
      <InspectorAddMenu anchorRef={addBtnRef} onClose={() => setAddMenuOpen(false)} />
    )}
    </>
  );
}
