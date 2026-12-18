import type { RuntimeEvent, TurnEndReason } from "@shared/contracts/ipc";
import type { ChatMessage } from "@shared/types/chat";
import type {
  TimelineItem,
  MessageTimelineItem,
  FileChangeTimelineItem,
  SubagentTimelineItem,
  SubagentProgressInfo,
} from "./conversation-timeline";
import {
  classifyToolExecution,
  summarizeToolCall,
} from "./tool-classifier";

export type ReduceOptions = {
  isRestoring?: boolean;
  parentToolCallId?: string;
  /** SDK 分配的唯一子代理 id（来自 envelope 顶层），同批次多子代理共享 parentToolCallId，
   *  卡片定位以 subagentId 优先。 */
  subagentId?: string;
  /** Current session ID — used to guard session-opened clearing. */
  currentSessionId?: string | null;
  /** 事件时间基准（毫秒）；缺省时取当前时间。测试可注入固定时钟。 */
  now?: number;
};

type Classified = ReturnType<typeof classifyToolExecution>;
type SubagentClassified = Extract<Classified, { kind: "subagent" }>;

function nextId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createInitialTimeline(): TimelineItem[] {
  return [];
}

/**
 * 定位子代理卡片。subagentId 是 SDK 分配的唯一身份（同批次多子代理共享
 * parentToolCallId），优先精确匹配；找不到时回退采用 tool-start 创建的
 * 占位卡片（未绑定 subagentId、toolCallId 为父 task 调用 id）——占位卡片
 * 一次性被首个到达的子代理事件采用，之后以各自 subagentId 区分。
 * 返回匹配项 index，找不到返回 -1。
 */
function matchSubagentItem(
  items: TimelineItem[],
  subagentId: string | undefined,
  parentToolCallId: string | undefined,
): number {
  if (subagentId !== undefined) {
    const byId = items.findIndex(
      (item) => item.kind === "subagent" && item.subagentId === subagentId,
    );
    if (byId >= 0) return byId;
  }
  if (parentToolCallId !== undefined) {
    const placeholder = items.findIndex(
      (item) =>
        item.kind === "subagent" &&
        item.subagentId === undefined &&
        item.toolCallId === parentToolCallId,
    );
    if (placeholder >= 0) return placeholder;
  }
  return -1;
}

/**
 * 压缩边界事件：在顶层时间线（或子代理嵌套 timeline）中按 boundaryId 查找
 * 已存在的 compression-boundary 项并更新其状态；compressing 阶段去重追加，
 * 失败的 "Runtime not ready" 静默忽略。
 */
function applyCompressionBoundary(
  state: TimelineItem[],
  event: Extract<RuntimeEvent, { type: "compression-boundary" }>,
): TimelineItem[] {
  const index = state.findIndex(
    (item) => item.kind === "compression-boundary" && item.id === event.boundaryId,
  );
  if (event.status === "compressing") {
    if (index >= 0) return state;
    const finalized = finalizeStreamingAssistant(state);
    return [
      ...finalized,
      {
        kind: "compression-boundary",
        id: event.boundaryId,
        status: "compressing",
        createdAt: Date.now(),
      },
    ];
  }
  if (index < 0) {
    if (event.status === "failed" && event.errorMessage === "Runtime not ready") {
      return state;
    }
    return [
      ...state,
      {
        kind: "compression-boundary",
        id: event.boundaryId,
        status: event.status,
        errorMessage: event.errorMessage,
        createdAt: Date.now(),
      },
    ];
  }
  return state.map((item) =>
    item.kind === "compression-boundary" && item.id === event.boundaryId
      ? { ...item, status: event.status, errorMessage: event.errorMessage }
      : item,
  );
}

export function reduceTimeline(
  state: TimelineItem[],
  event: RuntimeEvent,
  options: ReduceOptions = {},
): TimelineItem[] {
  const now = options.now ?? Date.now();
  if (event.type === "session-opened") {
    // Only clear the timeline if the session actually changed.
    // Same session re-emitting session-opened (e.g. SDK recovery)
    // must not wipe the display.
    if (options.isRestoring) return state;
    if (options.currentSessionId && event.sessionId === options.currentSessionId) return state;
    return [];
  }

  if (
    (options.parentToolCallId || options.subagentId) &&
    event.type !== "approval-requested" &&
    event.type !== "status" &&
    event.type !== "user-message"
  ) {
    return routeToSubagent(state, options.subagentId, options.parentToolCallId, event, now);
  }

  if (event.type === "status") {
    if (event.runtimeState === "streaming") {
      // streaming 开始/续流：清掉上一回合遗留的 turn-end 条目，
      // 避免旧收尾行留在新一轮回复上方。
      const turnStart = findCurrentTurnStart(state);
      const turnEndIndex = findCurrentTurnEndIndex(state, turnStart);
      if (turnEndIndex >= 0) {
        return state.filter((_, index) => index !== turnEndIndex);
      }
      return state;
    }
    const runtimeFailed = event.runtimeState === "error";
    const finalized = finalizeStreamingThinking(
      state.map((item) => {
        if (item.kind === "message" && item.isStreaming) {
          return { ...item, isStreaming: false };
        }
        // 子代理卡片的终态只由 subagent-lifecycle / 终态 progress 驱动：异步后台任务
        // 在 task 工具返回后仍在运行，主回合结束时必然收到 status: ready，此处绝不能
        // 把 running 卡片一并终结。只有 runtime 真正报错才降级为 error。
        if (runtimeFailed && item.kind === "subagent" && item.status === "running") {
          return { ...item, status: "error" as const };
        }
        return item;
      }),
      now,
    );
    if (runtimeFailed) return closeTurn(finalized, now, "error");
    if (event.runtimeState === "ready" && event.turnEnd?.final !== false) {
      return closeTurn(finalized, now, event.turnEnd?.reason ?? "completed");
    }
    return finalized;
  }

  if (event.type === "subagent-lifecycle") {
    const parentToolCallId = event.parentToolCallId;
    // Terminal states: update status and persist sessionFile
    if (
      event.status === "completed" ||
      event.status === "failed" ||
      event.status === "aborted"
    ) {
      const targetIndex = matchSubagentItem(state, event.subagentId, event.parentToolCallId);
      if (targetIndex < 0) return state;
      return state.map((item, index) => {
        if (index !== targetIndex || item.kind !== "subagent") return item;
        return {
          ...item,
          status: event.status === "completed" ? ("completed" as const) : ("error" as const),
          sessionFile: event.sessionFile ?? item.sessionFile,
          subagentId: event.subagentId ?? item.subagentId,
        };
      });
    }

    // Started: find existing or create new SubagentTimelineItem
    if (event.status === "started") {
      const existingIndex = matchSubagentItem(state, event.subagentId, event.parentToolCallId);
      if (existingIndex >= 0) {
        return state.map((item, index) => {
          if (index !== existingIndex || item.kind !== "subagent") return item;
          // lifecycle 的 event.agent 是 SDK 解析后的真实 role（覆盖 batch/flat
          // 两种 task 调用形态）；tool-start 可能已用旧参数键回退成 "subagent"，
          // 这里必须用真值修正，否则卡片一直显示 fallback 标签。
          return {
            ...item,
            subagentName: event.agent,
            sessionFile: event.sessionFile,
            subagentId: event.subagentId ?? item.subagentId,
          };
        });
      }
      // Create new item (lifecycle arrived before tool-start for the task tool)
      const baseState = finalizeStreamingAssistant(state);
      const newItem: SubagentTimelineItem = {
        kind: "subagent",
        id: nextId("subagent"),
        toolCallId: parentToolCallId ?? event.subagentId,
        subagentName: event.agent,
        taskName: event.description ?? "",
        description: event.description ?? "",
        status: "running",
        preview: event.description ?? event.agent,
        previewKind: "description",
        lastUpdatedAt: Date.now(),
        timeline: [],
        sessionFile: event.sessionFile,
        subagentId: event.subagentId,
      };
      return [...baseState, newItem];
    }

    return state;
  }

  if (event.type === "subagent-progress") {
    // 进度事件只刷新 progress 细节，item 的终态 status 仍由 lifecycle 驱动。
    return applySubagentProgress(state, event);
  }
  if (event.type === "subagent-follow-up") {
    // 用户对已完成/空闲子代理追加一轮指令：在嵌套 timeline 末尾追加一条 user 消息，
    // 仅当卡片处于终态（completed/error）时置回 running；清空 progress 以便新一轮重新累计。
    const index = matchSubagentItem(state, event.subagentId, event.parentToolCallId);
    if (index < 0) return state;
    return state.map((item, i) => {
      if (i !== index || item.kind !== "subagent") return item;
      const userItem: MessageTimelineItem = {
        kind: "message",
        id: nextId("user"),
        role: "user",
        text: event.message,
        isStreaming: false,
      };
      return {
        ...item,
        timeline: [...item.timeline, userItem],
        status:
          item.status === "completed" || item.status === "error"
            ? ("running" as const)
            : item.status,
        progress: undefined,
        lastUpdatedAt: Date.now(),
      };
    });
  }
  if (event.type === "compression-boundary") {
    return applyCompressionBoundary(state, event);
  }

  if (event.type === "user-message") {
    const finalized = finalizeStreamingThinking(finalizeStreamingAssistant(state), now);
    return [
      ...finalized,
      {
        kind: "message",
        id: nextId("user"),
        role: "user",
        text: event.text,
        isStreaming: false,
        createdAt: now,
      },
    ];
  }

  if (event.type === "image-generated") {
    const finalized = finalizeStreamingAssistant(state);
    return [
      ...finalized,
      {
        kind: "image",
        id: nextId("img"),
        role: "assistant",
        b64: event.b64,
        mimeType: event.mimeType,
        cachedPath: event.cachedPath,
        isStreaming: false,
      },
    ];
  }

  if (event.type === "text-delta") {
    const currentTurnStart = findCurrentTurnStart(state);
    const streamingIndex = findStreamingAssistantIndex(
      state,
      currentTurnStart,
      event.contentIndex,
    );
    if (streamingIndex >= 0) {
      const message = state[streamingIndex];
      if (message?.kind === "message" && message.role === "assistant") {
        return appendAssistantDelta(state, streamingIndex, event.delta);
      }
    }
    if (event.delta.trim() === ".") {
      return state;
    }
    // 被工具分隔的文字是新气泡：不再合并同 contentIndex 的旧气泡。
    // agent loop 每轮 LLM 回复 contentIndex 从 0 重置，旧合并逻辑会把所有回复堆进第一个气泡。
    const finalized = finalizeStreamingAssistant(state);
    const message: MessageTimelineItem = {
      kind: "message",
      id: nextId("msg"),
      role: "assistant",
      text: event.delta,
      isStreaming: true,
      contentIndex: event.contentIndex,
      createdAt: now,
    };
    // contentIndex 重置（已有同 ci 且被工具打断的气泡）→ 追加末尾，落在工具之后；
    // 否则按 ci 升序插入，保留同一回复内递增 ci 的相对顺序。
    const contentIndexReset =
      findInterruptedAssistantIndex(finalized, currentTurnStart, event.contentIndex) >= 0;
    const insertAt =
      contentIndexReset ||
      shouldAppendAfterToolActivity(finalized, currentTurnStart, event.contentIndex)
        ? finalized.length
        : findInsertIndexForContent(finalized, currentTurnStart, event.contentIndex);
    return [
      ...finalized.slice(0, insertAt),
      message,
      ...finalized.slice(insertAt),
    ];
  }

  if (event.type === "thinking-start") {
    const currentTurnStart = findCurrentTurnStart(state);
    const contentIndexReset = hasContentIndexInTurn(state, currentTurnStart, event.contentIndex);
    const insertAt =
      contentIndexReset || shouldAppendAfterToolActivity(state, currentTurnStart, event.contentIndex)
        ? state.length
        : findInsertIndexForContent(state, currentTurnStart, event.contentIndex);
    return [
      ...state.slice(0, insertAt),
      {
        kind: "thinking",
        id: nextId("think"),
        contentIndex: event.contentIndex,
        text: "",
        status: "streaming",
        startedAt: now,
      },
      ...state.slice(insertAt),
    ];
  }

  if (event.type === "thinking-delta") {
    const targetIndex = findThinkingIndex(state, event.contentIndex);
    if (targetIndex < 0) return state;
    return state.map((item, index) =>
      index === targetIndex && item.kind === "thinking"
        ? { ...item, text: `${item.text}${event.delta}` }
        : item,
    );
  }

  if (event.type === "thinking-end") {
    const targetIndex = findThinkingIndex(state, event.contentIndex);
    if (targetIndex < 0) return state;
    return state.map((item, index) =>
      index === targetIndex && item.kind === "thinking"
        ? { ...item, status: "final" as const, endedAt: now, text: "" }
        : item,
    );
  }

  if (event.type === "tool-start") {
    const classified = classifyToolExecution(event.toolName, event.args, event.intent);
    if (classified.kind === "subagent") {
      return upsertSubagentItem(state, classified, event);
    }
    return upsertToolItem(state, classified, event, options);
  }

  if (event.type === "tool-end") {
    // Locate the contiguous run of file-change rows for this toolCallId: one tool
    // call can expand into several rows via SDK perFileResults.
    const runStart = state.findIndex(
      (item) => item.kind === "file-change" && item.toolCallId === event.toolCallId,
    );
    let runEnd = runStart;
    while (runEnd >= 0 && runEnd + 1 < state.length) {
      const next = state[runEnd + 1];
      if (next.kind !== "file-change" || next.toolCallId !== event.toolCallId) break;
      runEnd += 1;
    }
    const fileChangeRun =
      runStart >= 0
        ? (state.slice(runStart, runEnd + 1) as FileChangeTimelineItem[])
        : [];
    const existing = fileChangeRun[0];
    const resultDetails =
      existing !== undefined ? extractResultDetails(event.result, existing.toolName) : null;

    // perFileResults: expand into one file-change row per entry, replacing the
    // whole run in place (entries share the toolCallId, keeping relative position).
    if (
      existing !== undefined &&
      resultDetails?.perFileResults &&
      resultDetails.perFileResults.length > 0
    ) {
      const expanded: FileChangeTimelineItem[] = resultDetails.perFileResults.map(
        (entry, index) => ({
          kind: "file-change",
          // First entry keeps the original row's id only when it was a single row.
          id: index === 0 && fileChangeRun.length === 1 ? existing.id : nextId("tool"),
          toolCallId: existing.toolCallId,
          toolName: existing.toolName,
          contentIndex: existing.contentIndex,
          filePath: entry.path ?? resultDetails.filePath ?? existing.filePath,
          before: entry.oldText ?? existing.before,
          after: entry.newText ?? existing.after,
          diff: entry.diff,
          operation: opToOperation(entry.op) ?? resultDetails.operation ?? existing.operation,
          isError: event.isError,
          errorDetail:
            event.isError && event.result != null ? stringifyResult(event.result) : undefined,
          completed: true,
          restored: existing.restored,
        }),
      );
      return [...state.slice(0, runStart), ...expanded, ...state.slice(runEnd + 1)];
    }

    return state.map((item) => {
      if (!("toolCallId" in item) || item.toolCallId !== event.toolCallId) return item;
      if (item.kind === "subagent") {
        // background: true —— task 工具已把子代理注册为后台 job 并立即返回，result 只是
        // 注册回执，子代理仍在运行：不得设终态，也不得用回执文本覆盖 result。
        if (event.background === true) return item;
        return {
          ...item,
          status: event.isError ? ("error" as const) : ("completed" as const),
          result: event.result != null ? stringifyResult(event.result) : undefined,
        };
      }
      if (item.kind === "tool-call" || item.kind === "context-read") {
        return {
          ...item,
          isError: event.isError,
          errorDetail:
            event.isError && event.result != null ? stringifyResult(event.result) : undefined,
          completed: true,
        };
      }
      if (item.kind === "file-change") {
        // Already expanded: a later tool-end without fresh perFileResults must only
        // refresh completion state — never re-expand or fabricate entries.
        if (fileChangeRun.length > 1) {
          return {
            ...item,
            isError: event.isError,
            errorDetail:
              event.isError && event.result != null ? stringifyResult(event.result) : undefined,
            completed: true,
          };
        }
        return {
          ...item,
          isError: event.isError,
          errorDetail:
            event.isError && event.result != null ? stringifyResult(event.result) : undefined,
          completed: true,
          operation: resultDetails?.operation ?? item.operation,
          ...(resultDetails
            ? {
                before: resultDetails.before ?? item.before,
                after: resultDetails.after ?? item.after,
                filePath: resultDetails.filePath ?? item.filePath,
                diff: resultDetails.diff ?? item.diff,
              }
            : {}),
        };
      }
      return item;
    });
  }

  if (event.type === "skill-state") {
    // `discovered` 不进入主时间线 —— 它在 reducer 层被忽略，保留在原始 runtime transcript。
    if (event.phase === "discovered") return state;
    const finalized = finalizeStreamingAssistant(state);
    return [
      ...finalized,
      {
        kind: "skill-state",
        id: nextId("skill-state"),
        phase: event.phase,
        skillName: event.skillName,
        origin: event.origin,
        sourcePath: event.sourcePath,
        contentHash: event.contentHash,
        denyCode: event.denyCode,
        toolName: event.toolName,
        message: event.message,
      },
    ];
  }

  return state;
}

function finalizeStreamingAssistant(state: TimelineItem[]): TimelineItem[] {
  return state.map((item) =>
    item.kind === "message" && item.isStreaming ? { ...item, isStreaming: false } : item,
  );
}

function findCurrentTurnStart(state: TimelineItem[]): number {
  for (let index = state.length - 1; index >= 0; index -= 1) {
    const item = state[index];
    if (item.kind === "message" && item.role === "user") {
      return index + 1;
    }
  }
  return 0;
}

/** 把仍在流式中的思考块收尾为 final（清空正文，保留时长信息所需的起止时间）。 */
function finalizeStreamingThinking(state: TimelineItem[], now: number): TimelineItem[] {
  return state.map((item) =>
    item.kind === "thinking" && item.status === "streaming"
      ? { ...item, status: "final" as const, endedAt: now, text: "" }
      : item,
  );
}

/** 从 turnStart 起倒查当前回合是否已有 turn-end 条目。 */
function findCurrentTurnEndIndex(state: TimelineItem[], turnStart: number): number {
  for (let i = state.length - 1; i >= turnStart; i -= 1) {
    if (state[i].kind === "turn-end") return i;
  }
  return -1;
}

/** 回合内第一条用户消息（steer 追加的用户消息不算回合起点）。 */
function findTurnOpeningUserItem(
  state: TimelineItem[],
  turnStart: number,
): MessageTimelineItem | undefined {
  let opening: MessageTimelineItem | undefined;
  for (let index = turnStart - 1; index >= 0; index -= 1) {
    const item = state[index];
    if (item.kind === "turn-end") break;
    if (item.kind === "message" && item.role === "user") opening = item;
  }
  return opening;
}

/**
 * 回合收尾：当前回合（最近一条用户消息之后）尚无 turn-end 时，追加一条。
 * startedAt 取该回合用户消息的 createdAt，取不到则退化为 now。
 */
function closeTurn(state: TimelineItem[], now: number, reason: TurnEndReason): TimelineItem[] {
  const turnStart = findCurrentTurnStart(state);
  if (turnStart === 0) return state;
  if (findCurrentTurnEndIndex(state, turnStart) >= 0) return state;
  const userItem = findTurnOpeningUserItem(state, turnStart);
  const startedAt =
    userItem?.kind === "message" && userItem.role === "user" && userItem.createdAt != null
      ? userItem.createdAt
      : now;
  return [...state, { kind: "turn-end" as const, id: nextId("turn"), startedAt, endedAt: now, endReason: reason }];
}

function findInsertIndexForContent(
  state: TimelineItem[],
  turnStart: number,
  contentIndex: number | undefined,
): number {
  if (contentIndex === undefined) {
    return state.length;
  }

  for (let index = turnStart; index < state.length; index += 1) {
    const itemContentIndex = getItemContentIndex(state[index]);
    if (itemContentIndex !== undefined && itemContentIndex > contentIndex) {
      return index;
    }
  }

  return state.length;
}
/**
 * contentIndex 在同一轮 LLM 回复内是唯一块索引；agent loop 每轮从 0 重置。
 * 当前 turn 内已存在同 ci 条目 ⇒ 该 ci 属于新一轮回复 ⇒ 应回到会话末尾
 * （当前进度处），而不是按 ci 排序插回早期条目之间。
 */
function hasContentIndexInTurn(
  state: TimelineItem[],
  turnStart: number,
  contentIndex: number,
): boolean {
  for (let index = turnStart; index < state.length; index += 1) {
    if (getItemContentIndex(state[index]) === contentIndex) return true;
  }
  return false;
}


function findStreamingAssistantIndex(
  state: TimelineItem[],
  turnStart: number,
  contentIndex: number | undefined,
): number {
  for (let index = state.length - 1; index >= turnStart; index -= 1) {
    const item = state[index];
    if (item.kind !== "message" || item.role !== "assistant" || !item.isStreaming) continue;
    if (hasToolActivityAfterIndex(state, index)) continue;
    if (contentIndex === undefined || item.contentIndex === contentIndex) {
      return index;
    }
  }
  return -1;
}

function findInterruptedAssistantIndex(
  state: TimelineItem[],
  turnStart: number,
  contentIndex: number | undefined,
): number {
  if (contentIndex === undefined) {
    return -1;
  }

  for (let index = state.length - 1; index >= turnStart; index -= 1) {
    const item = state[index];
    if (
      item.kind === "message" &&
      item.role === "assistant" &&
      item.contentIndex === contentIndex &&
      hasToolActivityAfterIndex(state, index)
    ) {
      return index;
    }
  }

  return -1;
}

function appendAssistantDelta(
  state: TimelineItem[],
  messageIndex: number,
  delta: string,
): TimelineItem[] {
  const item = state[messageIndex];
  if (!item || item.kind !== "message" || item.role !== "assistant") {
    return state;
  }
  const updated = state.slice();
  updated[messageIndex] = { ...item, text: item.text + delta, isStreaming: true };
  return updated;
}

function findThinkingIndex(state: TimelineItem[], contentIndex: number): number {
  for (let index = state.length - 1; index >= 0; index -= 1) {
    const item = state[index];
    if (item.kind === "thinking" && item.status === "streaming" && item.contentIndex === contentIndex) {
      return index;
    }
  }
  return -1;
}

function getItemContentIndex(item: TimelineItem): number | undefined {
  if (item.kind === "thinking") {
    return item.contentIndex;
  }
  if (item.kind === "message" && item.role === "assistant") {
    return item.contentIndex;
  }
  if (item.kind === "tool-call" || item.kind === "context-read" || item.kind === "file-change") {
    return item.contentIndex;
  }
  return undefined;
}

function upsertToolItem(
  state: TimelineItem[],
  classified: ReturnType<typeof classifyToolExecution>,
  event: Extract<RuntimeEvent, { type: "tool-start" }>,
  options: ReduceOptions = {},
): TimelineItem[] {
  const existingIndex = state.findIndex(
    (item) =>
      (item.kind === "tool-call" ||
        item.kind === "context-read" ||
        item.kind === "file-change") &&
      item.toolCallId === event.toolCallId,
  );

  const existing =
    existingIndex >= 0
      ? state[existingIndex]
      : undefined;

  const contentIndex = event.contentIndex ?? (existing as { contentIndex?: number } | undefined)?.contentIndex;
  const item = buildToolItem(
    classified,
    event.toolCallId,
    event.toolName,
    contentIndex,
    existing?.id,
    options,
  );
  const merged =
    existing && "isError" in existing
      ? {
          ...item,
          isError: existing.isError,
          errorDetail: existing.errorDetail,
          ...("completed" in existing ? { completed: existing.completed } : {}),
          ...("restored" in existing ? { restored: existing.restored } : {}),
          ...("diff" in existing && typeof existing.diff === "string"
            ? { diff: existing.diff }
            : {}),
          ...("intent" in existing && existing.intent != null && !("intent" in item && item.intent != null)
            ? { intent: existing.intent }
            : {}),
          ...("args" in existing && existing.args != null && !("args" in item && item.args != null)
            ? { args: existing.args }
            : {}),
        }
      : item;


  if (existingIndex >= 0) {
    return state.map((entry, index) => (index === existingIndex ? merged : entry));
  }

  const baseState = finalizeStreamingAssistant(state);
  const turnStart = findCurrentTurnStart(baseState);
  const contentIndexReset =
    contentIndex !== undefined && hasContentIndexInTurn(baseState, turnStart, contentIndex);
  const insertAt =
    contentIndexReset || shouldAppendAfterToolActivity(baseState, turnStart, contentIndex)
      ? baseState.length
      : findInsertIndexForContent(baseState, turnStart, contentIndex);

  return [
    ...baseState.slice(0, insertAt),
    merged,
    ...baseState.slice(insertAt),
  ];
}

function hasToolActivityAfterIndex(state: TimelineItem[], index: number): boolean {
  for (let cursor = index + 1; cursor < state.length; cursor += 1) {
    const item = state[cursor];
    if (item.kind === "tool-call" || item.kind === "context-read" || item.kind === "file-change") {
      return true;
    }
  }
  return false;
}

function shouldAppendAfterToolActivity(
  state: TimelineItem[],
  turnStart: number,
  contentIndex: number | undefined,
): boolean {
  if (contentIndex !== 0) {
    return false;
  }

  let sawTool = false;
  let sawMessageBeforeTools = false;

  for (let index = turnStart; index < state.length; index += 1) {
    const item = state[index];
    if (item.kind === "tool-call" || item.kind === "context-read" || item.kind === "file-change") {
      sawTool = true;
      continue;
    }
    if (
      !sawTool &&
      item.kind === "message" &&
      item.role === "assistant" &&
      item.contentIndex === 0
    ) {
      sawMessageBeforeTools = true;
    }
    if (
      sawTool &&
      item.kind === "message" &&
      item.role === "assistant" &&
      item.contentIndex === 0
    ) {
      return !sawMessageBeforeTools;
    }
  }

  return sawTool && !sawMessageBeforeTools;
}

function buildToolItem(
  classified: ReturnType<typeof classifyToolExecution>,
  toolCallId: string,
  fallbackName: string,
  contentIndex: number | undefined,
  id = nextId("tool"),
  options: ReduceOptions = {},
): TimelineItem {
  const toolName = "toolName" in classified ? classified.toolName : fallbackName;
  if (classified.kind === "subagent") {
    throw new Error("SubagentTimelineItem must be built via upsertSubagentItem");
  }
  if (classified.kind === "context-read") {
    return {
      id,
      toolCallId,
      toolName: classified.toolName,
      contentIndex,
      kind: "context-read",
      filePath: classified.filePath,
      lineRange: classified.lineRange,
      intent: classified.intent,
      isError: false,
      completed: false,
    };
  }
  if (classified.kind === "file-change") {
    return {
      id,
      toolCallId,
      toolName: classified.toolName,
      contentIndex,
      kind: "file-change",
      filePath: classified.filePath,
      operation: classified.operation,
      before: classified.before,
      after: classified.after,
      isError: false,
      completed: false,
      restored: options.isRestoring ?? false,
    };
  }
  return {
    id,
    toolCallId,
    toolName,
    contentIndex,
    kind: "tool-call",
    summary: classified.summary,
    isError: false,
    completed: false,
    intent: "intent" in classified ? classified.intent : undefined,
    args: "args" in classified ? classified.args : undefined,
  };
}

type PerFileResult = {
  path?: string;
  diff?: string;
  oldText?: string;
  newText?: string;
  op?: string;
};

type FileChangeResultDetails = Partial<FileChangeTimelineItem> & {
  perFileResults?: PerFileResult[];
};

/**
 * Map an SDK patch `op` string onto the A/M/D operation semantics.
 * Unknown/missing ops (e.g. "move") keep the caller's existing operation.
 */
function opToOperation(op: unknown): FileChangeTimelineItem["operation"] | undefined {
  if (op === "create") return "added";
  if (op === "update" || op === "modified") return "modified";
  if (op === "delete") return "deleted";
  return undefined;
}

/**
 * Extract ground-truth before/after/diff/path/operation from an SDK tool result's
 * `details`, plus per-file results (SDK EditToolDetails.perFileResults) used to
 * expand one tool call into several file-change rows.
 * Returns null when the result shape doesn't carry details or the tool is unrecognised.
 */
function extractResultDetails(
  result: unknown,
  toolName: string,
): FileChangeResultDetails | null {
  if (!result || typeof result !== "object") return null;
  const r = result as Record<string, unknown>;
  const details = r.details as Record<string, unknown> | undefined;
  if (!details || typeof details !== "object") return null;

  if (toolName === "edit") {
    const patch: FileChangeResultDetails = {};
    if (typeof details.oldText === "string") patch.before = details.oldText;
    if (typeof details.newText === "string") patch.after = details.newText;
    if (typeof details.diff === "string") patch.diff = details.diff;
    if (typeof details.path === "string") patch.filePath = details.path;
    // `details.move` / `details.sourcePath` are tolerated: a move is displayed as
    // modified (no 4th operation), and the final path comes from `details.path`.
    const operation = opToOperation(details.op);
    if (operation) patch.operation = operation;
    if (Array.isArray(details.perFileResults)) {
      patch.perFileResults = details.perFileResults
        .filter(
          (entry): entry is Record<string, unknown> =>
            !!entry && typeof entry === "object" && !Array.isArray(entry),
        )
        .map((entry) => ({
          path: typeof entry.path === "string" ? entry.path : undefined,
          diff: typeof entry.diff === "string" ? entry.diff : undefined,
          oldText: typeof entry.oldText === "string" ? entry.oldText : undefined,
          newText: typeof entry.newText === "string" ? entry.newText : undefined,
          op: typeof entry.op === "string" ? entry.op : undefined,
        }));
    }
    return Object.keys(patch).length > 0 ? patch : null;
  }

  if (toolName === "write") {
    const patch: Partial<FileChangeTimelineItem> = {};
    if (typeof details.resolvedPath === "string") patch.filePath = details.resolvedPath;
    return Object.keys(patch).length > 0 ? patch : null;
  }

  if (toolName === "delete") {
    const patch: Partial<FileChangeTimelineItem> = {};
    if (typeof details.path === "string") patch.filePath = details.path;
    return Object.keys(patch).length > 0 ? patch : null;
  }

  return null;
}

function stringifyResult(result: unknown): string {
  if (typeof result === "string") return result;
  try {
    return JSON.stringify(result);
  } catch {
    return String(result);
  }
}

function upsertSubagentItem(
  state: TimelineItem[],
  classified: SubagentClassified,
  event: Extract<RuntimeEvent, { type: "tool-start" }>,
): TimelineItem[] {
  const existingIndex = state.findIndex(
    (item) => item.kind === "subagent" && item.toolCallId === event.toolCallId,
  );

  if (existingIndex >= 0) {
    return state.map((item, index) => {
      if (index !== existingIndex || item.kind !== "subagent") return item;
      return {
        ...item,
        subagentName: classified.subagentName,
        taskName: classified.taskName,
        description: classified.description,
        contentIndex: event.contentIndex ?? item.contentIndex,
      };
    });
  }

  const baseState = finalizeStreamingAssistant(state);
  const newItem: SubagentTimelineItem = {
    kind: "subagent",
    id: nextId("subagent"),
    toolCallId: event.toolCallId,
    contentIndex: event.contentIndex,
    subagentName: classified.subagentName,
    taskName: classified.taskName,
    description: classified.description,
    status: "running",
    preview: classified.description,
    previewKind: "description",
    lastUpdatedAt: Date.now(),
    timeline: [],
  };
  return [...baseState, newItem];
}

/** 从 subagent-progress 事件提取 progress 细节（不含 status）。 */
function buildProgressInfo(
  event: Extract<RuntimeEvent, { type: "subagent-progress" }>,
): SubagentProgressInfo {
  return {
    lastIntent: event.lastIntent,
    currentTool: event.currentTool,
    toolCount: event.toolCount,
    requests: event.requests,
    tokens: event.tokens,
    contextTokens: event.contextTokens,
    contextWindow: event.contextWindow,
  };
}

/**
 * 终态 progress 事件映射为时间线终态（仅用于兜底创建）；
 * pending/running 一律映射为 running。
 */
function statusFromProgressStatus(
  status: Extract<RuntimeEvent, { type: "subagent-progress" }>["status"],
): SubagentTimelineItem["status"] {
  if (status === "completed") return "completed";
  if (status === "failed" || status === "aborted") return "error";
  return "running";
}

/**
 * 子代理进度事件：按 parentToolCallId（或 subagentId）定位已有 SubagentTimelineItem，
 * 刷新 progress 细节；终态 progress 可推进卡片状态，running/pending 则保留现值
 * （不复活已终态卡片）。找不到时兜底创建卡片（lifecycle started 缺失场景），
 * agent/task 名取自事件本身。
 */
function applySubagentProgress(
  state: TimelineItem[],
  event: Extract<RuntimeEvent, { type: "subagent-progress" }>,
  now = Date.now(),
): TimelineItem[] {
  const key = event.parentToolCallId ?? event.subagentId;
  const index = matchSubagentItem(state, event.subagentId, event.parentToolCallId);

  if (index >= 0) {
    const nextStatus = statusFromProgressStatus(event.status);
    return state.map((item, i) => {
      if (i !== index || item.kind !== "subagent") return item;
      return {
        ...item,
        // 终态 progress（completed/failed/aborted）覆盖 running；running/pending
        // 保持现值，避免把已完成/失败的卡片复活成运行中。
        status: nextStatus !== "running" ? nextStatus : item.status,
        progress: buildProgressInfo(event),
        sessionFile: event.sessionFile ?? item.sessionFile,
        subagentId: event.subagentId ?? item.subagentId,
        lastUpdatedAt: now,
      };
    });
  }

  const newItem: SubagentTimelineItem = {
    kind: "subagent",
    id: nextId("subagent"),
    toolCallId: key,
    subagentName: event.agent,
    taskName: event.task ?? "",
    description: event.task ?? event.agent,
    status: statusFromProgressStatus(event.status),
    preview: event.task ?? event.agent,
    previewKind: "description",
    lastUpdatedAt: now,
    timeline: [],
    sessionFile: event.sessionFile,
    subagentId: event.subagentId,
    progress: buildProgressInfo(event),
  };
  return [...finalizeStreamingAssistant(state), newItem];
}

/**
 * Convert a RuntimeEvent into a TimelineItem for subagent timeline display.
 * Handles the event types that can appear inside a subagent session.
 * Returns null for events that shouldn't produce timeline items
 * (status, session-opened, tool-end, approval-requested).
 */
function timelineItemFromEvent(event: RuntimeEvent): TimelineItem | null {
  switch (event.type) {
    case "text-delta":
      return {
        kind: "message",
        id: nextId("sa-msg"),
        role: "assistant",
        text: event.delta,
        isStreaming: true,
        contentIndex: event.contentIndex,
      };

    case "thinking-start":
      return {
        kind: "thinking",
        id: nextId("sa-think"),
        contentIndex: event.contentIndex,
        text: "",
        status: "streaming",
        startedAt: Date.now(),
      };

    case "thinking-delta":
      return {
        kind: "thinking",
        id: nextId("sa-think"),
        contentIndex: event.contentIndex,
        text: event.delta,
        status: "streaming",
      };

    case "tool-start": {
      const classified = classifyToolExecution(event.toolName, event.args, event.intent);
      if (classified.kind === "subagent") {
        // Nested subagent: create a SubagentTimelineItem
        return {
          kind: "subagent",
          id: nextId("sa-sub"),
          toolCallId: event.toolCallId,
          contentIndex: event.contentIndex,
          subagentName: classified.subagentName,
          taskName: classified.taskName,
          description: classified.description,
          status: "running",
          preview: classified.description,
          previewKind: "description",
          lastUpdatedAt: Date.now(),
          timeline: [],
        };
      }
      return buildToolItem(classified, event.toolCallId, event.toolName, event.contentIndex);
    }

    case "tool-end": {
      // tool-end doesn't produce a new item; it updates an existing one.
      // Handled by the caller (routeToSubagent) via find-and-patch.
      return null;
    }

    case "user-message":
      return {
        kind: "message",
        id: nextId("sa-msg"),
        role: "user",
        text: event.text,
        isStreaming: false,
        createdAt: Date.now(),
      };

    case "skill-state":
      // 子代理时间线同样不显示 discovered，避免刷屏。
      if (event.phase === "discovered") return null;
      return {
        kind: "skill-state",
        id: nextId("skill-state"),
        phase: event.phase,
        skillName: event.skillName,
        origin: event.origin,
        sourcePath: event.sourcePath,
        contentHash: event.contentHash,
        denyCode: event.denyCode,
        toolName: event.toolName,
        message: event.message,
      };

    default:
      return null;
  }
}

function routeToSubagent(
  state: TimelineItem[],
  subagentId: string | undefined,
  parentToolCallId: string | undefined,
  event: RuntimeEvent,
  now: number,
): TimelineItem[] {
  const idx = matchSubagentItem(state, subagentId, parentToolCallId);
  if (idx < 0) return state;

  const target = state[idx];
  if (target.kind !== "subagent") return state;

  if (event.type === "tool-end") {
    return state.map((item, index) => {
      if (index !== idx || item.kind !== "subagent") return item;
      const updatedTimeline = item.timeline.map((child) => {
        if (child.kind === "subagent" && child.toolCallId === event.toolCallId) {
          // background: true —— 嵌套 task 已注册后台 job 并立即返回，result 只是注册回执，
          // 嵌套子代理仍在运行：不得设终态，也不得用回执文本覆盖 result。
          if (event.background === true) return child;
          return {
            ...child,
            status: event.isError ? ("error" as const) : ("completed" as const),
            result: event.result != null ? stringifyResult(event.result) : undefined,
            lastUpdatedAt: now,
          };
        }
        if (child.kind === "tool-call" && child.toolCallId === event.toolCallId) {
          return {
            ...child,
            completed: true,
            isError: event.isError,
            errorDetail: event.isError ? stringifyResult(event.result) : undefined,
          };
        }
        if (child.kind === "context-read" && child.toolCallId === event.toolCallId) {
          return {
            ...child,
            completed: true,
            isError: event.isError,
            errorDetail: event.isError ? stringifyResult(event.result) : undefined,
          };
        }
        return child;
      });
      return { ...item, timeline: updatedTimeline, lastUpdatedAt: now };
    });
  }

  // Handle compression-boundary: apply to the subagent's nested timeline
  if (event.type === "compression-boundary") {
    return state.map((item, index) =>
      index === idx && item.kind === "subagent"
        ? { ...item, timeline: applyCompressionBoundary(item.timeline, event), lastUpdatedAt: now }
        : item,
    );
  }

  // Handle thinking-delta: accumulate into existing thinking item
  if (event.type === "thinking-delta") {
    return state.map((item, index) => {
      if (index !== idx || item.kind !== "subagent") return item;
      const updatedTimeline = [...item.timeline];
      const lastIdx = updatedTimeline.length - 1;
      if (lastIdx >= 0 && updatedTimeline[lastIdx].kind === "thinking" && updatedTimeline[lastIdx].status === "streaming") {
        updatedTimeline[lastIdx] = {
          ...updatedTimeline[lastIdx],
          text: updatedTimeline[lastIdx].text + event.delta,
        };
      }
      return { ...item, timeline: updatedTimeline, lastUpdatedAt: now };
    });
  }

  // Handle thinking-end: finalize the last streaming thinking child item.
  // 事件不再删条目 —— 收尾成 final（endedAt=now、正文清空），找不到流式思考块则不变。
  if (event.type === "thinking-end") {
    return state.map((item, index) => {
      if (index !== idx || item.kind !== "subagent") return item;
      let targetIdx = -1;
      for (let i = item.timeline.length - 1; i >= 0; i -= 1) {
        const child = item.timeline[i];
        if (child.kind === "thinking" && child.status === "streaming") {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx < 0) return item;
      const updatedTimeline = item.timeline.map((child, i) =>
        i === targetIdx && child.kind === "thinking"
          ? { ...child, status: "final" as const, endedAt: now, text: "" }
          : child,
      );
      return { ...item, timeline: updatedTimeline, lastUpdatedAt: now };
    });
  }

  // Handle text-delta: accumulate into existing streaming message, or create new
  if (event.type === "text-delta") {
    return state.map((item, index) => {
      if (index !== idx || item.kind !== "subagent") return item;
      const updatedTimeline = [...item.timeline];
      const lastIdx = updatedTimeline.length - 1;
      if (lastIdx >= 0 && updatedTimeline[lastIdx].kind === "message" && updatedTimeline[lastIdx].isStreaming) {
        const msg = updatedTimeline[lastIdx];
        if (msg.kind === "message") {
          updatedTimeline[lastIdx] = { ...msg, text: msg.text + event.delta };
        }
        return { ...item, timeline: updatedTimeline, lastUpdatedAt: now };
      }
      // Fall through to create new item
      const childItem = timelineItemFromEvent(event);
      if (!childItem) return { ...item, lastUpdatedAt: now };
      return {
        ...item,
        timeline: [...updatedTimeline, childItem],
        preview: extractPreviewText(childItem),
        previewKind: classifyPreviewKind(childItem),
        lastUpdatedAt: now,
      };
    });
  }

  // Handle subagent-progress: refresh/create the nested subagent child item
  if (event.type === "subagent-progress") {
    const key = event.parentToolCallId ?? event.subagentId;
    return state.map((item, index) => {
      if (index !== idx || item.kind !== "subagent") return item;
      const childIndex = matchSubagentItem(item.timeline, event.subagentId, event.parentToolCallId);
      const progress = buildProgressInfo(event);
      if (childIndex >= 0) {
        // 已有嵌套卡片：刷新 progress；终态 progress（completed/failed/aborted）推进状态，
        // running/pending 保留现值，避免把已终态卡片复活成运行中。
        const nextStatus = statusFromProgressStatus(event.status);
        const updatedTimeline = item.timeline.map((child, i) => {
          if (i !== childIndex || child.kind !== "subagent") return child;
          return {
            ...child,
            status: nextStatus !== "running" ? nextStatus : child.status,
            progress,
            subagentId: event.subagentId ?? child.subagentId,
            lastUpdatedAt: now,
          };
        });
        return { ...item, timeline: updatedTimeline, lastUpdatedAt: now };
      }
      // 兜底创建嵌套子代理卡片（progress 先于嵌套 task tool-start 到达时）
      const childItem: SubagentTimelineItem = {
        kind: "subagent",
        id: nextId("sa-sub"),
        toolCallId: key,
        subagentName: event.agent,
        taskName: event.task ?? "",
        description: event.task ?? event.agent,
        status: statusFromProgressStatus(event.status),
        preview: event.task ?? event.agent,
        previewKind: "description",
        lastUpdatedAt: now,
        timeline: [],
        sessionFile: event.sessionFile,
        subagentId: event.subagentId,
        progress,
      };
      return {
        ...item,
        timeline: [...item.timeline, childItem],
        preview: extractPreviewText(childItem),
        previewKind: classifyPreviewKind(childItem),
        lastUpdatedAt: now,
      };
    });
  }

  // Handle subagent-follow-up: append a user message to the nested subagent child,
  // revive its status to running (only when terminal) and clear its progress.
  if (event.type === "subagent-follow-up") {
    return state.map((item, index) => {
      if (index !== idx || item.kind !== "subagent") return item;
      const childIndex = matchSubagentItem(item.timeline, event.subagentId, event.parentToolCallId);
      if (childIndex < 0) return item;
      const updatedTimeline = item.timeline.map((child, i) => {
        if (i !== childIndex || child.kind !== "subagent") return child;
        const userItem: MessageTimelineItem = {
          kind: "message",
          id: nextId("user"),
          role: "user",
          text: event.message,
          isStreaming: false,
        };
        return {
          ...child,
          timeline: [...child.timeline, userItem],
          status:
            child.status === "completed" || child.status === "error"
              ? ("running" as const)
              : child.status,
          progress: undefined,
          lastUpdatedAt: now,
        };
      });
      return { ...item, timeline: updatedTimeline, lastUpdatedAt: now };
    });
  }
  // Default: create new child item
  const childItem = timelineItemFromEvent(event);
  if (!childItem) {
    // Still update preview for tool-start
    if (event.type === "tool-start") {
      const summary = summarizeToolCall(event.toolName, event.args);
      return state.map((item, index) =>
        index === idx && item.kind === "subagent"
          ? {
              ...item,
              preview: summary && summary !== event.toolName ? summary : event.toolName,
              previewKind: "tool",
              previewToolName: event.toolName,
              lastUpdatedAt: now,
            }
          : item,
      );
    }
    return state;
  }

  return state.map((item, index) =>
    index === idx && item.kind === "subagent"
      ? {
          ...item,
          timeline: [...item.timeline, childItem],
          preview: extractPreviewText(childItem),
          previewKind: classifyPreviewKind(childItem),
          lastUpdatedAt: now,
        }
      : item,
  );
}

/** Extract preview text from a child timeline item. */
function extractPreviewText(item: TimelineItem): string {
  if (item.kind === "message") return item.text.slice(-60);
  if (item.kind === "tool-call") return item.summary;
  if (item.kind === "subagent") return item.preview;
  return "";
}

/** Classify preview kind from a child timeline item. */
function classifyPreviewKind(item: TimelineItem): SubagentTimelineItem["previewKind"] {
  if (item.kind === "message") return "text";
  if (item.kind === "tool-call" || item.kind === "subagent") return "tool";
  return "description";
}

export function deriveMessages(timeline: TimelineItem[]): ChatMessage[] {
  return timeline
    .filter((item): item is MessageTimelineItem => item.kind === "message")
    .map((item) => ({ id: item.id, role: item.role, text: item.text }));
}
