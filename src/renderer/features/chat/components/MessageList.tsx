import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { normalizeInspectorPath } from "@renderer/features/inspector/inspector-paths";
import type { FileChangeTimelineItem } from "../conversation-timeline";
import { ConversationTimeline } from "./ConversationTimeline";

const AUTO_SCROLL_THRESHOLD_PX = 24;

export function MessageList() {
  const t = useT(); // eslint-disable-line @typescript-eslint/no-unused-vars
  const timeline = useChatStore((state) => state.timeline);
  const runtimeState = useChatStore((state) => state.runtimeState);
  const projectPath = useChatStore((state) => state.projectPath);
  const openSubagentModal = useChatStore((state) => state.openSubagentModal);
  const [listNode, setListNode] = useState<HTMLElement | null>(null);
  const shouldStickToBottomRef = useRef(true);

  const listRef = useCallback((node: HTMLElement | null) => {
    setListNode(node);
  }, []);

  const handleFileChangeActivate = useCallback(async (item: FileChangeTimelineItem) => {
    if (!projectPath) return;
    const normalized = normalizeInspectorPath(projectPath, item.filePath);
    if (!normalized) return;

    useInspectorStore.getState().openInspector();

    const store = useInspectorStore.getState();

    // Deleted files no longer exist on disk — route straight to the git diff
    // without any disk reads (checkIsFileIgnored / openFilePreview).
    if (item.operation === "deleted") {
      store.openGitDiff(normalized);
      return;
    }

    // HTML files render in the web preview instead of the code/markdown
    // preview or git diff.
    if (/\.html?$/i.test(normalized)) {
      store.openLocalHtmlPreview({ projectPath, filePath: normalized });
      return;
    }

    if (item.toolName === "edit") {
      const result = await window.codeWave.checkIsFileIgnored({ projectPath, filePath: normalized });
      if (result.ok && result.isIgnored) {
        store.openFilePreview({
          projectPath,
          filePath: normalized,
          immediateContent: item.after,
          immediateContentComplete: item.completed && !item.restored && item.after.length > 0,
        });
      } else {
        store.openGitDiff(normalized);
      }
    } else {
      store.openFilePreview({
        projectPath,
        filePath: normalized,
        immediateContent: item.after,
        immediateContentComplete: item.completed && !item.restored && item.after.length > 0,
      });
    }
  }, [projectPath]);

  useEffect(() => {
    const node = listNode;
    if (!node) return;

    const handleScroll = () => {
      const distanceToBottom = node.scrollHeight - node.clientHeight - node.scrollTop;
      shouldStickToBottomRef.current = distanceToBottom <= AUTO_SCROLL_THRESHOLD_PX;
    };

    handleScroll();
    node.addEventListener("scroll", handleScroll);
    return () => node.removeEventListener("scroll", handleScroll);
  }, [listNode]);

  useLayoutEffect(() => {
    const node = listNode;
    if (!node || !shouldStickToBottomRef.current) return;
    node.scrollTop = node.scrollHeight;
  }, [timeline, runtimeState, listNode]);

  if (timeline.length === 0) {
    return null;
  }

  return (
    <section ref={listRef} className="timeline">
      <div className="timeline-inner">
        <ConversationTimeline
          timeline={timeline}
          runtimeState={runtimeState}
          onSubagentClick={openSubagentModal}
          onFileChangeActivate={handleFileChangeActivate}
        />
      </div>
    </section>
  );
}
