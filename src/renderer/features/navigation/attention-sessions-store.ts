import { create } from "zustand";
import type { AttentionSession } from "./attention-sessions";

/**
 * 「已停止会话」列表——纯内存态，不持久化，退出 app 即清空。
 * 由 ProjectRail 的 runtime 状态轮询驱动（见 attention-sessions.ts 的 diff）。
 */
type AttentionSessionsState = {
  bySessionId: Record<string, AttentionSession>;
  applyDiff: (upserts: AttentionSession[], removals: string[]) => void;
  remove: (sessionId: string) => void;
  clear: () => void;
};

export const useAttentionSessionsStore = create<AttentionSessionsState>((set) => ({
  bySessionId: {},
  applyDiff: (upserts, removals) =>
    set((state) => {
      if (upserts.length === 0 && removals.length === 0) return state;
      const bySessionId = { ...state.bySessionId };
      for (const sessionId of removals) {
        delete bySessionId[sessionId];
      }
      for (const entry of upserts) {
        bySessionId[entry.sessionId] = entry;
      }
      return { bySessionId };
    }),
  remove: (sessionId) =>
    set((state) => {
      if (!state.bySessionId[sessionId]) return state;
      const bySessionId = { ...state.bySessionId };
      delete bySessionId[sessionId];
      return { bySessionId };
    }),
  clear: () => set({ bySessionId: {} }),
}));
