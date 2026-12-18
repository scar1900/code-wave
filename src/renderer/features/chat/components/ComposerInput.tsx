import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useT } from "@renderer/i18n/useT";
import { collectAttachments, type AttachmentSource } from "../composer-attachments";
import { removePreviousSegment, type ComposerDraft } from "../composer-state";
import type { SlashCatalogItem, RoleAgentCatalogItem, SessionListItem } from "@shared/contracts/ipc";
import { ComposerTokenChip } from "./ComposerTokenChip";
import { ComposerSlashPalette, type ComposerSlashPaletteHandle } from "./ComposerSlashPalette";
import {
  ComposerMentionPalette,
  type ComposerMentionPaletteHandle,
} from "./ComposerMentionPalette";
import { fuzzyFilter, fuzzyFilterFilePaths } from "../fuzzy-match";


type ComposerInputProps = {
  draft: ComposerDraft;
  slashCommands: SlashCatalogItem[];
  roleAgents: RoleAgentCatalogItem[];
  projectFiles: string[];
  sessions: SessionListItem[];
  onDraftChange: (draft: ComposerDraft) => void;
  onInsertSlash: (command: SlashCatalogItem, triggerPos?: number) => void;
  onInsertRole: (item: RoleAgentCatalogItem, triggerPos?: number) => void;
  onSubmit: () => void;
  onAddAttachments?: (source: AttachmentSource) => void | Promise<void>;
  onSelectMentionFile: (path: string) => void;
  onSelectMentionSession: (session: SessionListItem) => void;
};

export function ComposerInput({
  draft,
  slashCommands,
  roleAgents,
  projectFiles,
  sessions,
  onDraftChange,
  onInsertSlash,
  onInsertRole,
  onSubmit,
  onAddAttachments,
  onSelectMentionFile,
  onSelectMentionSession,
}: ComposerInputProps) {
  const t = useT();
  const isComposingRef = useRef(false);
  const mentionPaletteRef = useRef<ComposerMentionPaletteHandle>(null);
  const slashPaletteRef = useRef<ComposerSlashPaletteHandle>(null);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const textareasRef = useRef(new Map<string, HTMLTextAreaElement>());

  const registerTextarea = useCallback(
    (segmentId: string) => (node: HTMLTextAreaElement | null) => {
      if (node) textareasRef.current.set(segmentId, node);
      else textareasRef.current.delete(segmentId);
    },
    [],
  );

  const MIN_TEXTAREA_HEIGHT = 56;
  const TOP_SAFE_MARGIN = 24;

  const syncTextareaHeights = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const textareas = Array.from(textareasRef.current.values()).sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    if (textareas.length === 0) return;

    // 阶段 1：全部 textarea 先置为 auto，保证后续读取的是自然内容高度，
    // 且读写不交错，前一个 textarea 的回写不会影响后一个的测量。
    for (const textarea of textareas) {
      textarea.style.height = "auto";
      textarea.style.overflowY = "hidden";
    }

    // 阶段 2：统一读取自然高度（不低于 56px 基线）。
    const measured = textareas.map((textarea) => {
      const naturalHeight = Math.max(MIN_TEXTAREA_HEIGHT, textarea.scrollHeight);
      const minHeight = Math.min(MIN_TEXTAREA_HEIGHT, naturalHeight);
      return { textarea, naturalHeight, minHeight };
    });

    // 阶段 3：全部恢复 56px 基线，使下面的几何读取基于基线布局而非 auto 高度布局。
    for (const { textarea, minHeight } of measured) {
      textarea.style.height = `${minHeight}px`;
    }

    // 阶段 4：基于基线布局读取 composer/welcome/chat 几何并计算预算。
    const composer = surface.closest<HTMLElement>(".composer");
    const composerTop = (composer ?? surface).getBoundingClientRect().top;
    const welcomeStage = surface.closest<HTMLElement>(".welcome-stage");
    let budget: number;
    if (composerTop === 0 && surface.getBoundingClientRect().top === 0) {
      // 无布局环境（如 jsdom）下，用视口高度推导预算，避免余量坍塌为 0。
      budget = Math.max(MIN_TEXTAREA_HEIGHT * textareas.length, window.innerHeight - TOP_SAFE_MARGIN);
    } else if (welcomeStage) {
      const margin = Math.max(0, composerTop - welcomeStage.getBoundingClientRect().top - TOP_SAFE_MARGIN);
      budget = MIN_TEXTAREA_HEIGHT * textareas.length + 2 * margin;
    } else {
      const chatStageBody = document.querySelector<HTMLElement>(".chat-stage-body");
      const margin = chatStageBody
        ? Math.max(0, composerTop - chatStageBody.getBoundingClientRect().top - TOP_SAFE_MARGIN)
        : 0;
      budget = MIN_TEXTAREA_HEIGHT * textareas.length + margin;
    }

    const baseTotal = measured.reduce((sum, entry) => sum + entry.minHeight, 0);
    const naturalTotal = measured.reduce((sum, entry) => sum + entry.naturalHeight, 0);

    if (naturalTotal <= budget) {
      surface.style.maxHeight = "";
      surface.style.overflowY = "";
      for (const { textarea, naturalHeight } of measured) {
        const target = `${naturalHeight}px`;
        if (textarea.style.height !== target) textarea.style.height = target;
        if (textarea.style.overflowY !== "hidden") textarea.style.overflowY = "hidden";
      }
      return;
    }

    if (baseTotal >= budget) {
      const maxHeight = `${budget}px`;
      if (surface.style.maxHeight !== maxHeight) surface.style.maxHeight = maxHeight;
      if (surface.style.overflowY !== "auto") surface.style.overflowY = "auto";
      return;
    }

    surface.style.maxHeight = "";
    surface.style.overflowY = "";
    let remaining = budget - baseTotal;
    for (const { textarea, naturalHeight, minHeight } of measured) {
      const extra = Math.min(naturalHeight - minHeight, remaining);
      remaining -= extra;
      const finalHeight = minHeight + extra;
      const target = `${finalHeight}px`;
      const targetOverflow = naturalHeight > finalHeight ? "auto" : "hidden";
      if (textarea.style.height !== target) textarea.style.height = target;
      if (textarea.style.overflowY !== targetOverflow) textarea.style.overflowY = targetOverflow;
    }
  }, []);

  // 受控 value 提交与文本实际回流（scrollHeight 更新）之间没有时序保证，
  // 因此文本变化除了在 layout effect 里同步重算外，还在下一帧兜底重算一次：
  // 帧回调执行时 DOM value 必然已是新值。
  // 使用 window 上的 rAF/cancelAnimationFrame：不依赖 Node 全局绑定，jsdom 与
  // Electron 渲染进程都保证存在。
  const heightSyncFrameRef = useRef<number | null>(null);
  const syncTextareaHeightsRef = useRef(syncTextareaHeights);
  syncTextareaHeightsRef.current = syncTextareaHeights;

  // 由所有 text segment 文本拼成的稳定 key：仅在真实文本内容变化时变化，
  // selection 移动等无关更新不会误触发高度重算。
  const textContentKey = useMemo(
    () =>
      draft.segments
        .map((segment) => (segment.kind === "text" ? segment.text : ""))
        .join(""),
    [draft.segments],
  );

  // 文本内容变化（受控 value 已提交）后重算高度：
  // layout effect 同步执行一次，requestAnimationFrame 在回流后兜底再执行一次，
  // 保证无论浏览器何时更新 scrollHeight，最终都基于新值测量。
  // 帧 id 存于 ref 并经回调最新引用调用，无 stale closure；cleanup 只取消
  // 尚未执行的旧帧，连续输入时过期帧不会覆盖最新高度。卸载时 effect 不再重跑，
  // 最终 cleanup 统一取消未执行的兜底帧，避免对已卸载组件的 DOM 写入。
  useLayoutEffect(() => {
    syncTextareaHeightsRef.current();
    heightSyncFrameRef.current = window.requestAnimationFrame(() => {
      heightSyncFrameRef.current = null;
      syncTextareaHeightsRef.current();
    });
    return () => {
      if (heightSyncFrameRef.current !== null) {
        window.cancelAnimationFrame(heightSyncFrameRef.current);
        heightSyncFrameRef.current = null;
      }
    };
  }, [textContentKey]);

  // 分段增删会改变 textarea 集合，需同步重算（textContentKey 变化时已覆盖文本变化）。
  const segmentCount = draft.segments.length;
  useLayoutEffect(() => {
    syncTextareaHeights();
  }, [segmentCount, syncTextareaHeights]);

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncTextareaHeights());
    observer.observe(surface);
    const composer = surface.closest<HTMLElement>(".composer");
    if (composer) observer.observe(composer);
    const boundary = surface.closest<HTMLElement>(".welcome-stage") ?? document.querySelector<HTMLElement>(".chat-stage-body");
    if (boundary) observer.observe(boundary);
    window.addEventListener("resize", syncTextareaHeights);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncTextareaHeights);
    };
  }, [syncTextareaHeights]);


  useLayoutEffect(() => {
    const textareas = textareasRef.current;
    return () => {
      const surface = surfaceRef.current;
      if (surface) {
        surface.style.maxHeight = "";
        surface.style.overflowY = "";
      }
      for (const textarea of textareas.values()) {
        textarea.style.height = "";
        textarea.style.overflowY = "";
      }
    };
  }, []);

  type TriggerInfo = { triggerPos: number; query: string } | null;

  function findTrigger(text: string, char: "/" | "@"): TriggerInfo {
    const pos = text.lastIndexOf(char);
    if (pos === -1) return null;
    return { triggerPos: pos, query: text.slice(pos + 1) };
  }

  const activeTextSegment = useMemo(() => {
    return draft.segments.find(
      (s) => s.kind === "text" && s.id === draft.selection.segmentId,
    );
  }, [draft.segments, draft.selection.segmentId]);

  const slashTrigger = useMemo(() => {
    if (!activeTextSegment || activeTextSegment.kind !== "text") return null;
    return findTrigger(activeTextSegment.text, "/");
  }, [activeTextSegment]);

  const roleTrigger = useMemo(() => {
    if (!activeTextSegment || activeTextSegment.kind !== "text") return null;
    return findTrigger(activeTextSegment.text, "@");
  }, [activeTextSegment]);

  const MAX_PER_SECTION = 30;

  const filteredSlashCommands = useMemo(() => {
    if (!slashTrigger) return [];
    return fuzzyFilter(slashTrigger.query, slashCommands, (cmd) => cmd.name, MAX_PER_SECTION);
  }, [slashTrigger, slashCommands]);

  const filteredRoleAgents = useMemo(() => {
    if (!roleTrigger) return [];
    return fuzzyFilter(roleTrigger.query, roleAgents, (item) => item.name, MAX_PER_SECTION);
  }, [roleTrigger, roleAgents]);

  const filteredMentionFiles = useMemo(() => {
    if (!roleTrigger) return [];
    return fuzzyFilterFilePaths(roleTrigger.query, projectFiles, MAX_PER_SECTION);
  }, [roleTrigger, projectFiles]);

  const filteredMentionSessions = useMemo(() => {
    if (!roleTrigger) return [];
    return fuzzyFilter(
      roleTrigger.query,
      sessions,
      (s) => s.title,
      MAX_PER_SECTION,
    );
  }, [roleTrigger, sessions]);

  const showSlashPalette =
    slashTrigger !== null && filteredSlashCommands.length > 0;

  const showRolePalette =
    roleTrigger !== null &&
    (filteredRoleAgents.length > 0 ||
      filteredMentionFiles.length > 0 ||
      filteredMentionSessions.length > 0);

  function handleFocus(segmentId: string, text: string) {
    onDraftChange({
      ...draft,
      selection: { segmentId, offset: text.length },
    });
  }

  function handleTextChange(segmentId: string, text: string) {
    onDraftChange({
      ...draft,
      segments: draft.segments.map((s) =>
        s.id === segmentId ? { ...s, text } : s,
      ),
      selection: { segmentId, offset: text.length },
    });
  }

  function handleRemoveSegment(segmentId: string) {
    onDraftChange({
      ...draft,
      segments: draft.segments.filter((s) => s.id !== segmentId),
      selection: {
        segmentId: draft.segments.find((s) => s.kind === "text")?.id ?? "text-0",
        offset: 0,
      },
    });
  }

  function clearAtTrigger() {
    if (!roleTrigger || !activeTextSegment || activeTextSegment.kind !== "text") return;
    onDraftChange({
      ...draft,
      segments: draft.segments.map((s) =>
        s.id === activeTextSegment.id
          ? { ...s, text: activeTextSegment.text.slice(0, roleTrigger.triggerPos) }
          : s,
      ),
      selection: { segmentId: activeTextSegment.id, offset: roleTrigger.triggerPos },
    });
  }

  function clearSlashTrigger() {
    if (!slashTrigger || !activeTextSegment || activeTextSegment.kind !== "text") return;
    onDraftChange({
      ...draft,
      segments: draft.segments.map((s) =>
        s.id === activeTextSegment.id
          ? { ...s, text: activeTextSegment.text.slice(0, slashTrigger.triggerPos) }
          : s,
      ),
      selection: { segmentId: activeTextSegment.id, offset: slashTrigger.triggerPos },
    });
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Arrow key navigation + Enter/Escape for slash palette
    if (showSlashPalette && slashPaletteRef.current) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        slashPaletteRef.current.navigateDown();
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        slashPaletteRef.current.navigateUp();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        slashPaletteRef.current.selectCurrent();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        clearSlashTrigger();
        return;
      }
    }

    // Arrow key navigation + Enter/Escape for mention palette
    if (showRolePalette && mentionPaletteRef.current) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        mentionPaletteRef.current.navigateDown();
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        mentionPaletteRef.current.navigateUp();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        mentionPaletteRef.current.selectCurrent();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        clearAtTrigger();
        return;
      }
    }

    if (event.key === "Tab") {
      if (showSlashPalette && filteredSlashCommands.length > 0) {
        event.preventDefault();
        onInsertSlash(filteredSlashCommands[0], slashTrigger?.triggerPos);
        return;
      }
      if (showRolePalette && filteredRoleAgents.length > 0) {
        event.preventDefault();
        onInsertRole(filteredRoleAgents[0], roleTrigger?.triggerPos);
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey && !isComposingRef.current) {
      event.preventDefault();
      onSubmit();
    }

    if (event.key === "Backspace") {
      const currentSegment = draft.segments.find(
        (s) => s.kind === "text" && s.id === draft.selection.segmentId,
      );
      if (
        currentSegment &&
        currentSegment.kind === "text" &&
        currentSegment.text === "" &&
        draft.selection.offset === 0
      ) {
        event.preventDefault();
        onDraftChange(removePreviousSegment(draft));
      }
    }
  }

  function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (!onAddAttachments) return;
    const source = collectAttachments(event.clipboardData, true, window.codeWave);
    if (!source) return;
    event.preventDefault();
    void onAddAttachments(source);
  }

  function handleDrop(event: React.DragEvent<HTMLTextAreaElement>) {
    if (!onAddAttachments) return;
    const source = collectAttachments(event.dataTransfer, false, window.codeWave);
    if (!source) return;
    event.preventDefault();
    void onAddAttachments(source);
  }

  function handleDragOver(event: React.DragEvent<HTMLTextAreaElement>) {
    if (event.dataTransfer.types.includes("Files")) {
      event.preventDefault();
    }
  }

  return (
    <div className="composer-shell">
      <div className="composer-input-surface" ref={surfaceRef}>
        {draft.segments.map((segment) => {
          if (segment.kind === "text") {
            return (
              <textarea
                key={segment.id}
                value={segment.text}
                ref={registerTextarea(segment.id)}
                placeholder={t("chat.composer.placeholder")}
                onChange={(event) => handleTextChange(segment.id, event.target.value)}
                onFocus={() => handleFocus(segment.id, segment.text)}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                onDrop={handleDrop}
                onDragOver={handleDragOver}
                onCompositionStart={() => { isComposingRef.current = true; }}
                onCompositionEnd={() => { isComposingRef.current = false; }}
                rows={1}
              />
            );
          }
          if (segment.kind === "slash-command" || segment.kind === "skill") {
            return (
              <ComposerTokenChip
                key={segment.id}
                label={`/${segment.commandName}`}
                onRemove={() => handleRemoveSegment(segment.id)}
              />
            );
          }
          if (segment.kind === "agent-role") {
            return (
              <ComposerTokenChip
                key={segment.id}
                label={`@${segment.name}`}
                onRemove={() => handleRemoveSegment(segment.id)}
              />
            );
          }
          return null;
        })}
      </div>

      {showSlashPalette && (
        <ComposerSlashPalette
          ref={slashPaletteRef}
          commands={filteredSlashCommands}
          onSelect={(command) => {
            onInsertSlash(command, slashTrigger?.triggerPos);
          }}
        />
      )}

      {showRolePalette && (
        <ComposerMentionPalette
          ref={mentionPaletteRef}
          roles={filteredRoleAgents}
          files={filteredMentionFiles}
          sessions={filteredMentionSessions}
          onSelectRole={(item) => {
            onInsertRole(item, roleTrigger?.triggerPos);
          }}
          onSelectFile={(path) => {
            onSelectMentionFile(path);
            clearAtTrigger();
          }}
          onSelectSession={(session) => {
            onSelectMentionSession(session);
            clearAtTrigger();
          }}
        />
      )}
    </div>
  );
}
