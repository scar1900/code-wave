export const PERMISSION_CANCELLED_RESULT_TEXT = "Permission request cancelled";

export const TURN_ABORTED_CANCEL_REASON = "turn-aborted";

export const TURN_ABORTED_REPLACEMENT_TEXT =
  "Tool call cancelled: the turn was interrupted (user stop or steering), not a permission rejection. Retry if still needed.";

export function writeLockReplacementText(reason: string): string {
  return `Tool call blocked by workspace write lock: ${reason}. This is not a user permission rejection; retry shortly or serialize write commands.`;
}

/**
 * 把误导性的 "Permission request cancelled" 工具结果改写为真实取消原因。
 * 仅当 isError、结果文本精确匹配、且 reasons 里有对应 toolCallId 记录时改写；
 * 改写后删除该记录。其余情况返回 null（行为保持原样）。
 */
export function rewritePermissionCancelResult(
  toolCallId: string,
  isError: boolean,
  resultText: string,
  reasons: Map<string, string>,
): { content: Array<{ type: "text"; text: string }>; details: Record<string, never> } | null {
  if (!isError || resultText !== PERMISSION_CANCELLED_RESULT_TEXT) {
    return null;
  }
  const reason = reasons.get(toolCallId);
  if (reason === undefined) {
    return null;
  }
  reasons.delete(toolCallId);
  const text =
    reason === TURN_ABORTED_CANCEL_REASON
      ? TURN_ABORTED_REPLACEMENT_TEXT
      : writeLockReplacementText(reason);
  return { content: [{ type: "text", text }], details: {} };
}
