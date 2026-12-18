import type {
  GetCurrentGitBranchResult,
  InjectedSession,
  RuntimeEvent,
} from "@shared/contracts/ipc";
import { extractSubagentName, extractSubagentTaskName } from "@renderer/features/chat/tool-classifier";

export type BranchInfo = {
  label: string | null;
  isDetached: boolean;
  commitSha: string | null;
  isLoading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
};

export type EnvironmentSubagentItem = {
  id: string;
  subagentName: string;
  taskName: string;
  status: "running" | "completed" | "error";
  completedAt: number | null;
  /** 当前仍在运行的同批子代理数量（由 subagent-lifecycle 维护，UI 不展示）。 */
  activeSubagents?: number;
};

export type SubagentBatch = {
  items: EnvironmentSubagentItem[];
  batchStatus: "hidden" | "running" | "completed";
  completedAt: number | null;
  hideAt: number | null;
};

export type EnvironmentTodoItem = {
  id: string;
  step: string;
  status: "started" | "in_progress" | "completed";
  phase?: string;
};

export type TodoRound = {
  roundId: string;
  items: EnvironmentTodoItem[];
  expanded: boolean;
};

export type EnvironmentPanelState = {
  branch: BranchInfo;
  subagents: SubagentBatch;
  todoRound: TodoRound | null;
  injectedSessions: InjectedSession[];
};

export function createInitialEnvironmentPanelState(): EnvironmentPanelState {
  return {
    branch: {
      label: null,
      isDetached: false,
      commitSha: null,
      isLoading: false,
      error: null,
      lastUpdatedAt: null,
    },
    subagents: {
      items: [],
      batchStatus: "hidden",
      completedAt: null,
      hideAt: null,
    },
    todoRound: null,
    injectedSessions: [],
  };
}

export function reduceEnvironmentPanelState(
  state: EnvironmentPanelState,
  event: RuntimeEvent,
  input: { now: number },
): EnvironmentPanelState {
  if (event.type === "tool-start" && event.toolName === "task") {
    const obj = asRecord(event.args);
    const subagentName = extractSubagentName(obj);
    const taskName = extractSubagentTaskName(obj);
    // upsert：subagent-lifecycle 可能已先建条目，此处只刷新名称，保留状态与运行计数。
    const items: EnvironmentSubagentItem[] = state.subagents.items.some(
      (item) => item.id === event.toolCallId,
    )
      ? state.subagents.items.map((item) =>
          item.id === event.toolCallId ? { ...item, subagentName, taskName } : item,
        )
      : [
          ...state.subagents.items,
          {
            id: event.toolCallId,
            subagentName,
            taskName,
            status: "running",
            completedAt: null,
          },
        ];
    return {
      ...state,
      subagents: {
        items,
        batchStatus: "running",
        completedAt: null,
        hideAt: null,
      },
    };
  }

  if (
    event.type === "tool-end" &&
    event.background !== true &&
    state.subagents.items.some((item) => item.id === event.toolCallId)
  ) {
    const items = state.subagents.items.map((item) =>
      item.id === event.toolCallId
        ? {
            ...item,
            status: event.isError ? ("error" as const) : ("completed" as const),
            completedAt: input.now,
          }
        : item,
    );
    const everyItemComplete = items.every((item) => item.status !== "running");
    return {
      ...state,
      subagents: {
        items,
        batchStatus: everyItemComplete ? "completed" : "running",
        completedAt: everyItemComplete ? input.now : null,
        hideAt: everyItemComplete ? input.now + 10_000 : null,
      },
    };
  }

  // subagent-progress：刷新对应子代理的 currentTool，不改变 status/batch 语义。
  if (event.type === "subagent-progress") {
    const key = event.parentToolCallId ?? event.subagentId;
    if (!state.subagents.items.some((item) => item.id === key)) return state;
    const items = state.subagents.items.map((item) =>
      item.id === key ? { ...item, currentTool: event.currentTool } : item,
    );
    return {
      ...state,
      subagents: { ...state.subagents, items },
    };
  }

  // subagent-lifecycle：子代理条目的终态由 SDK 生命周期事件驱动；tool-end 只代表 task 工具
  // 返回，异步注册时后台子代理仍在运行。
  if (event.type === "subagent-lifecycle") {
    const parentToolCallId = event.parentToolCallId;
    if (parentToolCallId == null) return state;
    const target = state.subagents.items.find((item) => item.id === parentToolCallId);

    if (event.status === "started") {
      const items: EnvironmentSubagentItem[] = target
        ? state.subagents.items.map((item) =>
            item.id === parentToolCallId
              ? {
                  ...item,
                  activeSubagents: (item.activeSubagents ?? 0) + 1,
                  status: "running" as const,
                  completedAt: null,
                }
              : item,
          )
        : [
            ...state.subagents.items,
            {
              id: parentToolCallId,
              subagentName: event.agent,
              taskName: event.description ?? "",
              status: "running" as const,
              completedAt: null,
              activeSubagents: 1,
            },
          ];
      return {
        ...state,
        subagents: {
          items,
          batchStatus: "running",
          completedAt: null,
          hideAt: null,
        },
      };
    }

    if (!target) return state;
    const items = state.subagents.items.map((item) => {
      if (item.id !== parentToolCallId) return item;
      const activeSubagents = Math.max(0, (item.activeSubagents ?? 1) - 1);
      const next: EnvironmentSubagentItem = { ...item, activeSubagents };
      if (activeSubagents === 0) {
        next.status = event.status === "completed" ? "completed" : "error";
        next.completedAt = input.now;
      }
      return next;
    });
    const everyItemComplete = items.every((item) => item.status !== "running");
    return {
      ...state,
      subagents: {
        items,
        batchStatus: everyItemComplete ? "completed" : "running",
        completedAt: everyItemComplete ? input.now : null,
        hideAt: everyItemComplete ? input.now + 10_000 : null,
      },
    };
  }

  if (event.type === "tool-start" && event.toolName === "todo") {
    return reduceTodoOp(state, event);
  }

  if (event.type === "tool-end" && event.toolName === "todo" && !event.isError) {
    return reduceTodoResult(state, event);
  }

  if (event.type === "session-context-injected") {
    return addInjectedSession(state, event.injectedSession);
  }

  return state;
}

export function advanceEnvironmentPanelState(
  state: EnvironmentPanelState,
  now: number,
): EnvironmentPanelState {
  const subagents =
    state.subagents.hideAt !== null && now >= state.subagents.hideAt
      ? {
          items: [],
          batchStatus: "hidden" as const,
          completedAt: null,
          hideAt: null,
        }
      : state.subagents;

  return {
    ...state,
    subagents,
  };
}

export function applyGitBranchResult(
  state: EnvironmentPanelState,
  result: GetCurrentGitBranchResult,
  now: number,
): EnvironmentPanelState {
  return result.ok
    ? {
        ...state,
        branch: {
          label: result.branchName,
          isDetached: result.isDetached,
          commitSha: result.commitSha,
          isLoading: false,
          error: null,
          lastUpdatedAt: now,
        },
      }
    : {
        ...state,
        branch: {
          label: null,
          isDetached: false,
          commitSha: null,
          isLoading: false,
          error: result.detail,
          lastUpdatedAt: now,
        },
      };
}

export function startGitBranchLoad(state: EnvironmentPanelState): EnvironmentPanelState {
  return {
    ...state,
    branch: {
      label: null,
      isDetached: false,
      commitSha: null,
      isLoading: true,
      error: null,
      lastUpdatedAt: state.branch.lastUpdatedAt,
    },
  };
}

export function setTodoRoundExpanded(
  state: EnvironmentPanelState,
  expanded: boolean,
): EnvironmentPanelState {
  return state.todoRound
    ? {
        ...state,
        todoRound: {
          ...state.todoRound,
          expanded,
        },
      }
    : state;
}

export function getCollapsedTodoView(todoRound: TodoRound | null): {
  items: EnvironmentTodoItem[];
  hiddenCount: number;
} {
  if (!todoRound) {
    return { items: [], hiddenCount: 0 };
  }

  return todoRound.expanded || todoRound.items.length <= 5
    ? {
        items: todoRound.items,
        hiddenCount: 0,
      }
    : {
        items: todoRound.items.slice(0, 5),
        hiddenCount: todoRound.items.length - 5,
      };
}

export type InjectedSessionPatch = Partial<
  Pick<InjectedSession, "status" | "summary" | "error" | "sessionTitle">
>;

const MAX_VISIBLE_INJECTED_SESSIONS = 3;

export function addInjectedSession(
  state: EnvironmentPanelState,
  session: InjectedSession,
): EnvironmentPanelState {
  const existingIndex = state.injectedSessions.findIndex(
    (item) => item.sessionFile === session.sessionFile,
  );
  if (existingIndex === -1) {
    return { ...state, injectedSessions: [...state.injectedSessions, session] };
  }
  const existing = state.injectedSessions[existingIndex];
  // A failed record does not count as injected; a fresh attempt replaces it.
  // An in-flight or successful record blocks duplicate injection.
  if (existing.status !== "error") {
    return state;
  }
  return {
    ...state,
    injectedSessions: state.injectedSessions.map((item, index) =>
      index === existingIndex ? session : item,
    ),
  };
}

export function updateInjectedSession(
  state: EnvironmentPanelState,
  id: string,
  patch: InjectedSessionPatch,
): EnvironmentPanelState {
  if (!state.injectedSessions.some((item) => item.id === id)) {
    return state;
  }
  return {
    ...state,
    injectedSessions: state.injectedSessions.map((item) => {
      if (item.id !== id) return item;
      const next: InjectedSession = { ...item, ...patch };
      // Leaving the error state clears the stale reason; a failed update
      // keeps the previous summary (usually empty).
      if (next.status !== "error") {
        delete next.error;
      }
      return next;
    }),
  };
}

export function removeInjectedSession(
  state: EnvironmentPanelState,
  id: string,
): EnvironmentPanelState {
  if (!state.injectedSessions.some((item) => item.id === id)) {
    return state;
  }
  return {
    ...state,
    injectedSessions: state.injectedSessions.filter((item) => item.id !== id),
  };
}

export function isSessionInjected(state: EnvironmentPanelState, sessionFile: string): boolean {
  return state.injectedSessions.some(
    (item) =>
      item.sessionFile === sessionFile &&
      (item.status === "injecting" || item.status === "injected"),
  );
}

export function getCollapsedInjectedView(
  items: InjectedSession[],
  expanded: boolean,
): { items: InjectedSession[]; hiddenCount: number } {
  return expanded || items.length <= MAX_VISIBLE_INJECTED_SESSIONS
    ? { items, hiddenCount: 0 }
    : {
        items: items.slice(0, MAX_VISIBLE_INJECTED_SESSIONS),
        hiddenCount: items.length - MAX_VISIBLE_INJECTED_SESSIONS,
      };
}

function reduceTodoResult(
  state: EnvironmentPanelState,
  event: { toolCallId: string; result?: unknown },
): EnvironmentPanelState {
  const phases = parsePhasesFromResult(event.result);
  if (phases.length === 0) return state;

  const incoming = mapPhasesToItems(phases);
  if (incoming.length === 0) return state;

  return {
    ...state,
    todoRound: buildTodoRoundFromItems(state.todoRound, event.toolCallId, incoming),
  };
}

function reduceTodoOp(
  state: EnvironmentPanelState,
  event: { toolCallId: string; args: unknown },
): EnvironmentPanelState {
  const obj = asRecord(event.args);
  const op = typeof obj.op === "string" ? obj.op : null;
  if (!op) return state;

  switch (op) {
    case "init": {
      let list = Array.isArray(obj.list) ? obj.list : [];
      if (list.length === 0 && Array.isArray(obj.items) && obj.items.length > 0) {
        const phase = typeof obj.phase === "string" ? obj.phase : "Tasks";
        list = [
          {
            phase,
            items: obj.items.filter((item: unknown) => typeof item === "string"),
          },
        ];
      }
      if (list.length === 0) return state;

      const items = list.flatMap((entry: unknown) => {
        const phaseObj = asRecord(entry);
        if (typeof phaseObj.phase !== "string") return [];
        const items = Array.isArray(phaseObj.items) ? phaseObj.items : [];
        return items
          .filter((item: unknown) => typeof item === "string")
          .map((step: string) => ({
            id: normalizeStep(step),
            step,
            status: "started" as const,
            phase: phaseObj.phase as string,
          }));
      });

      if (items.length === 0) return state;

      return {
        ...state,
        todoRound: {
          roundId: event.toolCallId,
          expanded: false,
          items,
        },
      };
    }

    case "append": {
      const rawItems = Array.isArray(obj.items) ? obj.items : [];
      if (rawItems.length === 0) return state;

      if (!state.todoRound) {
        // No existing round — treat like init with a default phase
        const items = rawItems
          .filter((item: unknown) => typeof item === "string")
          .map((step: string) => ({
            id: normalizeStep(step),
            step,
            status: "started" as const,
            phase: "Tasks",
          }));

        if (items.length === 0) return state;

        return {
          ...state,
          todoRound: {
            roundId: event.toolCallId,
            expanded: false,
            items,
          },
        };
      }

      const phaseFromArgs = typeof obj.phase === "string" ? obj.phase : undefined;
      const newItems = rawItems
        .filter((item: unknown) => typeof item === "string")
        .map((step: string) => ({
          id: normalizeStep(step),
          step,
          status: "started" as const,
          phase: phaseFromArgs,
        }));

      if (newItems.length === 0) return state;

      return {
        ...state,
        todoRound: {
          ...state.todoRound,
          items: [...state.todoRound.items, ...newItems],
        },
      };
    }

    case "start": {
      if (!state.todoRound) return state;
      const task = typeof obj.task === "string" ? obj.task : "";
      const phase = typeof obj.phase === "string" ? obj.phase : undefined;
      if (!task && !phase) return state;

      const targetId = task ? normalizeStep(task) : null;
      return {
        ...state,
        todoRound: {
          ...state.todoRound,
          items: state.todoRound.items.map((item) => {
            const matchesTask = targetId !== null && item.id === targetId;
            const matchesPhase = phase !== undefined && item.phase === phase;
            const shouldStart =
              targetId !== null
                ? matchesTask && (phase === undefined || item.phase === phase)
                : matchesPhase;
            return shouldStart ? { ...item, status: "in_progress" as const } : item;
          }),
        },
      };
    }

    case "done": {
      if (!state.todoRound) return state;
      const task = typeof obj.task === "string" ? obj.task : "";
      const phase = typeof obj.phase === "string" ? obj.phase : undefined;
      if (!task && !phase) {
        return {
          ...state,
          todoRound: {
            ...state.todoRound,
            items: state.todoRound.items.map((item) => ({
              ...item,
              status: "completed" as const,
            })),
          },
        };
      }

      const targetId = task ? normalizeStep(task) : null;
      return {
        ...state,
        todoRound: {
          ...state.todoRound,
          items: state.todoRound.items.map((item) => {
            const matchesTask = targetId !== null && item.id === targetId;
            const matchesPhase = phase !== undefined && item.phase === phase;
            const shouldComplete =
              targetId !== null
                ? matchesTask && (phase === undefined || item.phase === phase)
                : matchesPhase;
            return shouldComplete ? { ...item, status: "completed" as const } : item;
          }),
        },
      };
    }

    case "rm": {
      if (!state.todoRound) return state;
      const task = typeof obj.task === "string" ? obj.task : "";
      if (!task) return state;

      const targetId = normalizeStep(task);
      const phase = typeof obj.phase === "string" ? obj.phase : undefined;
      return {
        ...state,
        todoRound: {
          ...state.todoRound,
          items: state.todoRound.items.filter(
            (item) => !(item.id === targetId && (phase === undefined || item.phase === phase)),
          ),
        },
      };
    }

    case "drop": {
      if (!state.todoRound) return state;
      const phase = typeof obj.phase === "string" ? obj.phase : "";
      if (!phase) return state;

      return {
        ...state,
        todoRound: {
          ...state.todoRound,
          items: state.todoRound.items.filter((item) => item.phase !== phase),
        },
      };
    }

    case "view":
      return state;

    default:
      return state;
  }
}

type ParsedTodoPhase = {
  name: string;
  tasks: Array<{ content: string; status: string }>;
};

function parsePhasesFromResult(result: unknown): ParsedTodoPhase[] {
  if (!result || typeof result !== "object") return [];
  const details = asRecord((result as Record<string, unknown>).details);
  const phases = Array.isArray(details.phases) ? details.phases : [];
  return phases.flatMap((phase: unknown) => {
    const phaseObj = asRecord(phase);
    if (typeof phaseObj.name !== "string") return [];
    const tasks = Array.isArray(phaseObj.tasks) ? phaseObj.tasks : [];
    return [
      {
        name: phaseObj.name,
        tasks: tasks.flatMap((task: unknown) => {
          const taskObj = asRecord(task);
          if (typeof taskObj.content !== "string") return [];
          return [
            {
              content: taskObj.content,
              status: typeof taskObj.status === "string" ? taskObj.status : "pending",
            },
          ];
        }),
      },
    ];
  });
}

function mapPhasesToItems(phases: ParsedTodoPhase[]): EnvironmentTodoItem[] {
  return phases.flatMap((phase) =>
    phase.tasks
      .filter((task) => task.status !== "abandoned")
      .map((task) => ({
        id: normalizeStep(task.content),
        step: task.content,
        status: mapSdkTodoStatus(task.status),
        phase: phase.name,
      })),
  );
}

function mapSdkTodoStatus(status: string): EnvironmentTodoItem["status"] {
  if (status === "completed") return "completed";
  if (status === "in_progress") return "in_progress";
  return "started";
}

function buildTodoRoundFromItems(
  current: TodoRound | null,
  roundId: string,
  incoming: EnvironmentTodoItem[],
): TodoRound {
  const currentKeys = new Set(current?.items.map((item) => normalizeStep(item.step)) ?? []);
  const incomingKeys = new Set(incoming.map((item) => normalizeStep(item.step)));
  const overlaps = [...incomingKeys].some((key) => currentKeys.has(key));

  if (!current || !overlaps) {
    return {
      roundId,
      expanded: false,
      items: incoming,
    };
  }

  return {
    roundId: current.roundId,
    expanded: current.expanded,
    items: incoming,
  };
}

function normalizeStep(step: string): string {
  return step.trim().toLowerCase().replace(/\s+/g, "-");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
