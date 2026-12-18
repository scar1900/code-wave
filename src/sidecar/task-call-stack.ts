import type { RuntimeEventEnvelope } from "@shared/contracts/ipc";

/** A stack entry recording a `task` tool call in progress on the main agent. */
export type TaskCallEntry = {
  toolCallId: string;
  subagentName: string;
  taskName: string;
};

/**
 * Raw SDK event shape — we only read a few discriminant fields, so keep it
 * loose to avoid coupling to the internal SDK event union.
 */
export type SdkEvent = {
  type: string;
  toolName?: string;
  toolCallId?: string;
  args?: unknown;
};

/**
 * Maintains the main agent's in-flight `task` tool calls and stamps the
 * matching `parentToolCallId` on session events that fire while a task is
 * running, so the renderer can route them into the right subagent card.
 *
 * Only main-agent session events should drive this stack. Subagent events
 * arrive on a separate EventBus channel and carry their own parent linkage
 * (subagentParentMap). Feeding subagent events through this stack would
 * corrupt it — a nested `task` call inside a subagent would push/pop entries
 * on the main agent's stack, leaking stale `parentToolCallId` stamps onto
 * later main-agent output (the user-visible symptom: main-agent text showing
 * up inside a subagent's popup card).
 */
export class TaskCallStack {
  private entries: TaskCallEntry[] = [];

  reset(): void {
    this.entries.length = 0;
  }

  /**
   * Apply stack side-effects and parent stamping for one main-agent event.
   * Mutates the stack (push on task-start, remove on task-end, clear on
   * agent_end) and returns the envelope, stamped with `parentToolCallId`
   * when an event fires while at least one task is running.
   */
  apply<T extends RuntimeEventEnvelope>(mapped: T, event: SdkEvent): T {
    // agent_end: main agent's turn finished — clear residual entries as a
    // safety net. In normal flow every task-start has a matching task-end.
    if (event.type === "agent_end") {
      this.entries.length = 0;
      return mapped;
    }

    if (event.type === "tool_execution_start" && event.toolName === "task" && event.toolCallId) {
      const args =
        event.args && typeof event.args === "object"
          ? (event.args as Record<string, unknown>)
          : {};
      const subagentName =
        (typeof args.subagent_type === "string" && args.subagent_type) ||
        (typeof args.agent_type === "string" && args.agent_type) ||
        (typeof args.agent === "string" && args.agent) ||
        (typeof args.name === "string" && args.name) ||
        "subagent";
      const taskName =
        (typeof args.assignment === "string" && args.assignment) ||
        (typeof args.description === "string" && args.description) ||
        (typeof args.prompt === "string" ? args.prompt.slice(0, 80) : "");
      this.entries.push({ toolCallId: event.toolCallId, subagentName, taskName });
      return mapped;
    }

    // Remove by toolCallId. Parallel task calls can complete in any order, so
    // we must not assume LIFO — the previous top-only check leaked stale
    // entries whenever subagents finished out of order.
    if (
      event.type === "tool_execution_end" &&
      event.toolName === "task" &&
      event.toolCallId
    ) {
      const idx = this.entries.findIndex((entry) => entry.toolCallId === event.toolCallId);
      if (idx >= 0) {
        this.entries.splice(idx, 1);
      }
      return mapped;
    }

    // While at least one task is running, stamp non-control events with the
    // most recently started task's id so the renderer routes them correctly.
    // Control events (status / session-opened / approval-requested) are
    // excluded because the renderer handles them at the top level regardless
    // of parentToolCallId.
    if (
      this.entries.length > 0 &&
      mapped.event.type !== "status" &&
      mapped.event.type !== "session-opened" &&
      mapped.event.type !== "approval-requested"
    ) {
      return {
        ...mapped,
        parentToolCallId: this.entries[this.entries.length - 1].toolCallId,
      };
    }

    return mapped;
  }
}
