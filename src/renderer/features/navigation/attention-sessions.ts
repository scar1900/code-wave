import type { RuntimeHandle, RuntimeStatusEntry } from "@shared/contracts/ipc";
import { isSessionRunning } from "@renderer/features/chat/chat-store";

export type AttentionKind = "approval" | "completed" | "failed";

/**
 * 侧边栏「已停止会话」列表项：非当前活跃会话从运行中转出（完成 / 待审批 / 报错）
 * 后的临时记录。仅存内存，不持久化，退出 app 即清空。
 */
export type AttentionSession = {
  sessionId: string;
  handle: RuntimeHandle;
  projectId: string;
  sessionFile: string | null;
  title: string | null;
  kind: AttentionKind;
  stoppedAt: number;
};

type StateSnapshot = Pick<RuntimeStatusEntry, "runtimeState" | "appPhase">;

/** 真正在跑（不含 awaiting-approval——那属于已停下来的等待态）。 */
function isActivelyWorking(s: StateSnapshot): boolean {
  return (
    s.runtimeState === "streaming" ||
    s.runtimeState === "retrying" ||
    s.appPhase === "streaming" ||
    s.appPhase === "retrying"
  );
}

function isAwaitingApproval(s: StateSnapshot): boolean {
  return s.runtimeState === "awaiting-approval" || s.appPhase === "awaiting-approval";
}

function isFailed(entry: RuntimeStatusEntry): boolean {
  return (
    entry.runtimeState === "error" ||
    entry.appPhase === "runtime-error" ||
    entry.lifecycle === "error"
  );
}

function toAttention(
  entry: RuntimeStatusEntry,
  kind: AttentionKind,
  existing: Record<string, AttentionSession>,
  now: number,
): AttentionSession {
  const previous = existing[entry.sessionId as string];
  return {
    sessionId: entry.sessionId as string,
    handle: entry.handle,
    projectId: entry.projectId,
    sessionFile: entry.sessionFile,
    title: entry.sessionTitle,
    kind,
    stoppedAt: previous?.stoppedAt ?? now,
  };
}

/**
 * 对比两轮 listRuntimeStatuses 轮询快照，算出 attention 列表的增删。
 * 规则：
 * - 当前活跃 handle 永不进入列表（若在列表中则移除）；
 * - 恢复 streaming/retrying → 移除（例如审批通过后继续跑）；
 * - 非当前会话 awaiting-approval → approval；
 * - 从运行中变为 ready/idle → completed，变为 error → failed；
 * - 运行中的 entry 从快照消失（sidecar 崩溃/被 dispose）→ failed。
 */
export function diffAttentionSessions(
  prev: Record<RuntimeHandle, RuntimeStatusEntry>,
  next: Record<RuntimeHandle, RuntimeStatusEntry>,
  activeHandle: RuntimeHandle | null,
  existing: Record<string, AttentionSession>,
  now: number = Date.now(),
): { upserts: AttentionSession[]; removals: string[] } {
  const upserts = new Map<string, AttentionSession>();
  const removals = new Set<string>();

  for (const entry of Object.values(next)) {
    const sessionId = entry.sessionId;
    if (!sessionId) continue;
    if (entry.handle === activeHandle) {
      if (existing[sessionId]) removals.add(sessionId);
      continue;
    }
    if (isActivelyWorking(entry)) {
      if (existing[sessionId]) removals.add(sessionId);
      continue;
    }
    if (isAwaitingApproval(entry)) {
      upserts.set(sessionId, toAttention(entry, "approval", existing, now));
      continue;
    }
    // 终态：只有「之前在跑」才记录，避免把一直 idle 的 runtime 放进来。
    const before = prev[entry.handle];
    if (before && isSessionRunning(before)) {
      upserts.set(
        sessionId,
        toAttention(entry, isFailed(entry) ? "failed" : "completed", existing, now),
      );
    }
  }

  for (const before of Object.values(prev)) {
    if (!before.sessionId || before.handle === activeHandle) continue;
    if (next[before.handle]) continue;
    if (!isSessionRunning(before)) continue;
    upserts.set(before.sessionId, {
      sessionId: before.sessionId,
      handle: before.handle,
      projectId: before.projectId,
      sessionFile: before.sessionFile,
      title: before.sessionTitle,
      kind: "failed",
      stoppedAt: existing[before.sessionId]?.stoppedAt ?? now,
    });
  }

  for (const sessionId of upserts.keys()) {
    removals.delete(sessionId);
  }
  return { upserts: [...upserts.values()], removals: [...removals] };
}
