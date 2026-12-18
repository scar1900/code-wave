type AgentEndLike = { type: string; isTerminal?: boolean; messages?: unknown };

/** Type guard: keeps the role/stopReason reads checked instead of casting inline. */
function isAssistantMessage(
  message: unknown,
): message is { role: "assistant"; stopReason?: unknown } {
  return (
    typeof message === "object" &&
    message !== null &&
    "role" in message &&
    message.role === "assistant"
  );
}

/**
 * 终态 agent_end 且本轮最后一条 assistant 消息 stopReason === "length"。
 * SDK 已安排续跑/后台唤醒的 agent_end（isTerminal === false）不算。
 */
export function findOutputLimitedStop(event: AgentEndLike): boolean {
  if (event.type !== "agent_end" || event.isTerminal === false || !Array.isArray(event.messages)) {
    return false;
  }
  const lastAssistant = [...event.messages].reverse().find(isAssistantMessage);
  return lastAssistant?.stopReason === "length";
}

export const OUTPUT_LIMIT_CONTINUE_PROMPT =
  "Your previous response was cut off by the model's output token limit before it could finish. " +
  "Do not restart the task and do not repeat the reasoning you already did. Using the context you have, " +
  "continue immediately and produce concrete output in this turn: make the tool calls or write the answer " +
  "directly, keeping further deliberation to the minimum needed. Keep obeying the session's active mode " +
  "and constraints (for example plan mode's read-only rule).";

export type OutputLimitContinuationSession = {
  waitForIdle(): Promise<void>;
  readonly isStreaming?: boolean;
  prompt(
    text: string,
    options?: { synthetic?: boolean; expandPromptTemplates?: boolean },
  ): Promise<unknown>;
};

/**
 * 等 SDK 的 agent_end 收尾结束后发起一次合成续跑。返回 true 表示新回合已启动；
 * 等待超时后会话仍在 streaming 时返回 false（例如用户已抢先发送新消息）。
 */
export async function continueAfterOutputLimit(
  session: OutputLimitContinuationSession,
  options: { timeoutMs: number },
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, options.timeoutMs);
  });
  try {
    await Promise.race([session.waitForIdle(), timeout]);
  } finally {
    clearTimeout(timer);
  }
  if (session.isStreaming === true) return false;
  const forwarded = await session.prompt(OUTPUT_LIMIT_CONTINUE_PROMPT, {
    synthetic: true,
    expandPromptTemplates: false,
  });
  return forwarded !== false;
}
