import type { AssistantMessageEvent } from "@oh-my-pi/pi-ai";
import type {
  AgentId,
  RuntimeEventEnvelopeCore,
  RuntimeEvent,
} from "@shared/contracts/ipc";

type AgentContext = {
  projectId: string | null;
  agentId: AgentId;
  sessionId: string | null;
};

export function mapAssistantMessageEvent(
  ctx: AgentContext,
  event: AssistantMessageEvent,
): RuntimeEventEnvelopeCore | null {
  if (event.type === "text_delta" && typeof event.delta === "string") {
    return envelope(ctx, {
      type: "text-delta",
      delta: event.delta,
      contentIndex: event.contentIndex,
    });
  }

  if (event.type === "thinking_start") {
    return envelope(ctx, {
      type: "thinking-start",
      contentIndex: event.contentIndex,
    });
  }

  if (event.type === "thinking_delta") {
    return envelope(ctx, {
      type: "thinking-delta",
      contentIndex: event.contentIndex,
      delta: event.delta,
    });
  }

  if (event.type === "thinking_end") {
    return envelope(ctx, {
      type: "thinking-end",
      contentIndex: event.contentIndex,
    });
  }

  if (event.type === "toolcall_start" || event.type === "toolcall_delta") {
    const partialToolCall = readPartialToolCall(event);
    if (!partialToolCall) return null;
    return envelope(ctx, {
      type: "tool-start",
      toolName: partialToolCall.toolName,
      toolCallId: partialToolCall.toolCallId,
      args: partialToolCall.args,
      intent: partialToolCall.intent,
      contentIndex: event.contentIndex,
    });
  }

  if (event.type === "toolcall_end") {
    return envelope(ctx, {
      type: "tool-end",
      toolName: event.toolCall.name,
      toolCallId: event.toolCall.id,
      isError: false,
    });
  }

  return null;
}

/**
 * task 工具异步注册判定：SDK 在子代理以后台 job 运行时立即返回工具结果，
 * 其 details.async.state 为 "running"；同步路径 details 无 async 字段。
 */
export function isBackgroundTaskResult(
  toolName: string,
  result: unknown,
): boolean {
  if (toolName !== "task" || result == null || typeof result !== "object") {
    return false;
  }
  if (!("details" in result)) return false;
  const { details } = result;
  if (details == null || typeof details !== "object" || !("async" in details)) {
    return false;
  }
  const job = details.async;
  if (job == null || typeof job !== "object" || !("state" in job)) return false;
  return job.state === "running";
}

function readPartialToolCall(
  event: Extract<AssistantMessageEvent, { type: "toolcall_start" | "toolcall_delta" }>,
): {
  toolName: string;
  toolCallId: string;
  args: unknown;
  intent?: string;
} | null {
  const block = event.partial?.content?.[event.contentIndex];
  if (!block || typeof block !== "object") return null;
  const candidate = block as {
    type?: string;
    id?: string;
    name?: string;
    arguments?: unknown;
    intent?: unknown;
  };
  if (candidate.type !== "toolCall") return null;
  if (typeof candidate.id !== "string" || typeof candidate.name !== "string") return null;
  return {
    toolName: candidate.name,
    toolCallId: candidate.id,
    args: candidate.arguments ?? null,
    intent: typeof candidate.intent === "string" ? candidate.intent : undefined,
  };
}

function envelope(
  ctx: AgentContext,
  event: RuntimeEvent,
): RuntimeEventEnvelopeCore {
  return {
    projectId: ctx.projectId ?? "uninitialized",
    agentId: ctx.agentId,
    sessionId: ctx.sessionId,
    event,
  };
}
