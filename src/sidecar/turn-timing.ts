import type { TurnEndReason } from "@shared/contracts/ipc";

export const TURN_TIMING_ENTRY = "codewave-turn-timing";

export type ThinkingInterval = { key: string; startedAt: number; endedAt: number };
export type TurnTimingRecord = { version: 1; endReason: TurnEndReason; thinking: ThinkingInterval[] };

type AssistantEndEvent = {
  messages?: unknown;
  isTerminal?: boolean;
};

/** 从 agent_end 消息里取最后一条 assistant 消息，读不到时返回 undefined。 */
function lastAssistantStopReason(event: AssistantEndEvent): unknown {
  const messages = event.messages;
  if (!Array.isArray(messages)) return undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i] as { role?: unknown; stopReason?: unknown } | null;
    if (
      typeof message === "object" &&
      message !== null &&
      message.role === "assistant"
    ) {
      return message.stopReason;
    }
  }
  return undefined;
}

/**
 * 回合收尾原因：最后一条 assistant 消息的 stopReason —— aborted/error 原样映射，
 * 其余（stop/toolUse/length/缺失）都视为 completed。
 */
export function resolveTurnEndReason(event: { messages?: unknown }): TurnEndReason {
  const stopReason = lastAssistantStopReason(event);
  if (stopReason === "aborted") return "aborted";
  if (stopReason === "error") return "error";
  return "completed";
}

type ObserveEvent = {
  type?: unknown;
  assistantMessageEvent?: unknown;
};

/**
 * 回合计时追踪器：收集一轮内 thinking 区间，agent_end / prompt 失败时落一条
 * `codewave-turn-timing` 自定义条目。时间一律由调用方传入（now）。
 */
export function createTurnTimingTracker() {
  let dirty = false;
  let open: { key: string; startedAt: number } | null = null;
  let thinking: ThinkingInterval[] = [];

  function reset(): void {
    dirty = false;
    open = null;
    thinking = [];
  }

  function observe(event: ObserveEvent, now: number): void {
    if (event.type !== "message_update") return;
    const e = event.assistantMessageEvent as
      | { type?: unknown; partial?: unknown; contentIndex?: unknown }
      | undefined;
    if (!e || typeof e !== "object") return;
    if (e.type === "thinking_start") {
      const timestamp = (e.partial as { timestamp?: unknown } | undefined)?.timestamp;
      const rawKey = typeof timestamp === "number" ? timestamp : 0;
      open = { key: `${rawKey}:${String(e.contentIndex)}`, startedAt: now };
    } else if (e.type === "thinking_end") {
      if (open) {
        thinking.push({ key: open.key, startedAt: open.startedAt, endedAt: now });
      } else {
        const timestamp = (e.partial as { timestamp?: unknown } | undefined)?.timestamp;
        const rawKey = typeof timestamp === "number" ? timestamp : 0;
        thinking.push({ key: `${rawKey}:${String(e.contentIndex)}`, startedAt: now, endedAt: now });
      }
      open = null;
      dirty = true;
    }
  }

  function onAgentStart(): void {
    dirty = true;
  }

  function onAgentEnd(event: AssistantEndEvent, now: number): TurnTimingRecord | null {
    if (event.isTerminal === false) {
      // SDK 已安排续跑：回合未结束，open interval 与 thinking 原样保留。
      return null;
    }
    if (!dirty) {
      open = null;
      return null;
    }
    if (open) {
      thinking.push({ key: open.key, startedAt: open.startedAt, endedAt: now });
      open = null;
    }
    const thinkingCopy = [...thinking];
    reset();
    return { version: 1, endReason: resolveTurnEndReason(event), thinking: thinkingCopy };
  }

  function onPromptFailure(now: number): TurnTimingRecord | null {
    if (!dirty) return null;
    if (open) {
      thinking.push({ key: open.key, startedAt: open.startedAt, endedAt: now });
      open = null;
    }
    const thinkingCopy = [...thinking];
    reset();
    return { version: 1, endReason: "error", thinking: thinkingCopy };
  }

  return { reset, observe, onAgentStart, onAgentEnd, onPromptFailure };
}
