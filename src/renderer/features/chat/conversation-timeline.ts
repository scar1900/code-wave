import type { SkillGateOrigin, SkillGatePhase, SkillGateDenyCode, TurnEndReason } from "@shared/contracts/ipc";
import type { ChatMessage } from "@shared/types/chat";

export type MessageTimelineItem = {
  kind: "message";
  id: string;
  role: ChatMessage["role"];
  text: string;
  isStreaming: boolean;
  contentIndex?: number;
  createdAt?: number;
};

export type ThinkingTimelineItem = {
  kind: "thinking";
  id: string;
  contentIndex: number;
  text: string;
  status: "streaming" | "final";
  startedAt?: number;
  endedAt?: number;
};

export type ToolCallTimelineItem = {
  kind: "tool-call";
  id: string;
  toolCallId: string;
  toolName: string;
  contentIndex?: number;
  summary: string;
  isError: boolean;
  errorDetail?: string;
  completed?: boolean;
  /** The caller-supplied intent for MCP / skill calls. */
  intent?: string;
  /** Tool arguments, preserved for MCP / skill display. */
  args?: Record<string, unknown>;
  /** Merge count for subagent detail view — set only by collapseRepeatedOperations. */
  callCount?: number;
};

export type ContextReadTimelineItem = {
  kind: "context-read";
  id: string;
  toolCallId: string;
  toolName: string;
  contentIndex?: number;
  filePath: string;
  lineRange: string;
  intent?: string;
  isError: boolean;
  errorDetail?: string;
  completed?: boolean;
  /** Merge count for subagent detail view — set only by collapseRepeatedOperations. */
  readCount?: number;
};

/** 文件变更操作语义：新增 / 编辑 / 删除。 */
export type FileChangeOperation = "added" | "modified" | "deleted";

export type FileChangeTimelineItem = {
  kind: "file-change";
  id: string;
  toolCallId: string;
  toolName: "edit" | "write" | "delete";
  contentIndex?: number;
  filePath: string;
  /** 由工具输入/结果推导的操作语义，决定 A/M/D 展示与总结分类。 */
  operation: FileChangeOperation;
  before?: string;
  after: string;
  /** Unified diff from the tool result (SDK EditToolDetails.diff). */
  diff?: string;
  isError: boolean;
  errorDetail?: string;
  completed: boolean;
  restored: boolean;
  /** Merge count for subagent detail view — set only by collapseRepeatedOperations. */
  changeCount?: number;
};

/** 子代理实时进度细节，来自 SDK `task:subagent:progress` 事件。 */
export type SubagentProgressInfo = {
  lastIntent?: string;
  currentTool?: string;
  toolCount: number;
  requests: number;
  tokens: number;
  contextTokens?: number;
  contextWindow?: number;
};

export type SubagentTimelineItem = {
  kind: "subagent";
  id: string;
  toolCallId: string;
  contentIndex?: number;
  subagentName: string;
  taskName: string;
  description: string;
  status: "running" | "completed" | "error";
  preview: string;
  previewKind: "tool" | "text" | "description";
  previewToolName?: string;
  lastUpdatedAt: number;
  /** The subagent's final output, populated on completion. */
  result?: string;
  /** Subagent's internal event timeline, populated by routeToSubagent. */
  timeline: TimelineItem[];
  /** The subagent's own session file path, populated from lifecycle events. */
  sessionFile?: string;
  /** SDK registry id（来自 subagent-lifecycle/progress 事件的 subagentId），
   *  供 follow-up 续跑时定位 AgentRegistry；与 toolCallId 不一定相同。 */
  subagentId?: string;
  /** 子代理实时进度细节（由 subagent-progress 事件更新，不驱动 status）。 */
  progress?: SubagentProgressInfo;
};

export type CompressionBoundaryTimelineItem = {
  kind: "compression-boundary";
  id: string;
  status: "compressing" | "completed" | "failed";
  errorMessage?: string;
  createdAt: number;
};

export type ImageTimelineItem = {
  kind: "image";
  id: string;
  role: "assistant";
  b64: string;
  mimeType: string;
  cachedPath: string;
  isStreaming: boolean;
};

export type SkillStateTimelineItem = {
  kind: "skill-state";
  id: string;
  phase: SkillGatePhase;
  skillName: string;
  origin?: SkillGateOrigin;
  sourcePath?: string;
  contentHash?: string;
  denyCode?: SkillGateDenyCode;
  toolName?: string;
  message?: string;
};

/** 一回合的收尾条目：startedAt 为该回合用户消息的发送时间，endedAt 为回合结束时间。 */
export type TurnEndTimelineItem = {
  kind: "turn-end";
  id: string;
  startedAt: number;
  endedAt: number;
  endReason: TurnEndReason;
};

export type TimelineItem =
  | MessageTimelineItem
  | ThinkingTimelineItem
  | ToolCallTimelineItem
  | ContextReadTimelineItem
  | FileChangeTimelineItem
  | SubagentTimelineItem
  | CompressionBoundaryTimelineItem
  | ImageTimelineItem
  | SkillStateTimelineItem
  | TurnEndTimelineItem;
