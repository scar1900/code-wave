import { describe, expect, it } from "vitest";
import type { InjectedSession, RuntimeEvent } from "@shared/contracts/ipc";
import {
  addInjectedSession,
  advanceEnvironmentPanelState,
  createInitialEnvironmentPanelState,
  getCollapsedInjectedView,
  getCollapsedTodoView,
  isSessionInjected,
  reduceEnvironmentPanelState,
  removeInjectedSession,
  updateInjectedSession,
} from "./environment-panel-state";

describe("environment panel state", () => {
  it("starts a running subagent batch when a top-level task starts", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      taskStart("task-1", "executor", "Wire the environment panel"),
      { now: 1_000 },
    );

    expect(state.subagents.batchStatus).toBe("running");
    expect(state.subagents.items).toEqual([
      {
        id: "task-1",
        subagentName: "executor",
        taskName: "Wire the environment panel",
        status: "running",
        completedAt: null,
      },
    ]);
  });

  it("keeps a completed batch visible for ten seconds before hiding it", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      taskStart("task-1", "executor", "Wire the environment panel"),
      { now: 1_000 },
    );
    state = reduceEnvironmentPanelState(state, taskEnd("task-1", false), { now: 2_000 });

    expect(state.subagents.batchStatus).toBe("completed");
    expect(state.subagents.hideAt).toBe(12_000);

    const visible = advanceEnvironmentPanelState(state, 11_999);
    const hidden = advanceEnvironmentPanelState(state, 12_000);

    expect(visible.subagents.batchStatus).toBe("completed");
    expect(hidden.subagents.batchStatus).toBe("hidden");
    expect(hidden.subagents.items).toEqual([]);
  });

  it("cancels the hide timer when a new task starts during cooldown", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      taskStart("task-1", "executor", "Initial run"),
      { now: 1_000 },
    );
    state = reduceEnvironmentPanelState(state, taskEnd("task-1", false), { now: 2_000 });
    state = reduceEnvironmentPanelState(
      state,
      taskStart("task-2", "executor", "Second run"),
      { now: 6_000 },
    );

    expect(state.subagents.batchStatus).toBe("running");
    expect(state.subagents.hideAt).toBeNull();
    expect(state.subagents.items.map((item) => item.id)).toEqual(["task-1", "task-2"]);
  });

  it("keeps a background task running after its tool-end returns", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      taskStart("task-1", "executor", "Background run"),
      { now: 1_000 },
    );
    state = reduceEnvironmentPanelState(state, taskEnd("task-1", false, true), { now: 2_000 });

    expect(state.subagents.items).toEqual([
      {
        id: "task-1",
        subagentName: "executor",
        taskName: "Background run",
        status: "running",
        completedAt: null,
      },
    ]);
    expect(state.subagents.batchStatus).toBe("running");
    expect(state.subagents.completedAt).toBeNull();
    expect(state.subagents.hideAt).toBeNull();
  });

  it("completes a background task only when its subagent lifecycle ends", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      taskStart("task-1", "executor", "Background run"),
      { now: 1_000 },
    );
    state = reduceEnvironmentPanelState(state, taskEnd("task-1", false, true), { now: 2_000 });
    state = reduceEnvironmentPanelState(
      state,
      subagentLifecycle("sa-1", "started", "task-1", "explore", "Background run"),
      { now: 3_000 },
    );

    expect(state.subagents.items).toEqual([
      {
        id: "task-1",
        subagentName: "executor",
        taskName: "Background run",
        status: "running",
        completedAt: null,
        activeSubagents: 1,
      },
    ]);

    state = reduceEnvironmentPanelState(state, subagentLifecycle("sa-1", "completed", "task-1"), {
      now: 4_000,
    });

    expect(state.subagents.items).toEqual([
      {
        id: "task-1",
        subagentName: "executor",
        taskName: "Background run",
        status: "completed",
        completedAt: 4_000,
        activeSubagents: 0,
      },
    ]);
    expect(state.subagents.batchStatus).toBe("completed");
    expect(state.subagents.completedAt).toBe(4_000);
    expect(state.subagents.hideAt).toBe(14_000);
  });

  it("waits for every subagent in the same batch before completing the item", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      taskStart("task-1", "speckit", "Batch run"),
      { now: 1_000 },
    );
    state = reduceEnvironmentPanelState(state, taskEnd("task-1", false, true), { now: 2_000 });
    state = reduceEnvironmentPanelState(state, subagentLifecycle("sa-1", "started", "task-1"), {
      now: 3_000,
    });
    state = reduceEnvironmentPanelState(state, subagentLifecycle("sa-2", "started", "task-1"), {
      now: 3_100,
    });

    expect(state.subagents.items[0]?.activeSubagents).toBe(2);

    state = reduceEnvironmentPanelState(state, subagentLifecycle("sa-1", "completed", "task-1"), {
      now: 4_000,
    });

    expect(state.subagents.items[0]?.status).toBe("running");
    expect(state.subagents.items[0]?.activeSubagents).toBe(1);
    expect(state.subagents.batchStatus).toBe("running");
    expect(state.subagents.hideAt).toBeNull();

    state = reduceEnvironmentPanelState(state, subagentLifecycle("sa-2", "completed", "task-1"), {
      now: 5_000,
    });

    expect(state.subagents.items[0]?.status).toBe("completed");
    expect(state.subagents.items[0]?.activeSubagents).toBe(0);
    expect(state.subagents.batchStatus).toBe("completed");
    expect(state.subagents.hideAt).toBe(15_000);
  });

  it("keeps the lifecycle counters when a late task tool-start upserts the item", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      subagentLifecycle("sa-1", "started", "task-1", "explore", "Started first"),
      { now: 1_000 },
    );
    state = reduceEnvironmentPanelState(state, taskStart("task-1", "executor", "Started first"), {
      now: 2_000,
    });

    expect(state.subagents.items).toEqual([
      {
        id: "task-1",
        subagentName: "executor",
        taskName: "Started first",
        status: "running",
        completedAt: null,
        activeSubagents: 1,
      },
    ]);

    state = reduceEnvironmentPanelState(state, subagentLifecycle("sa-1", "completed", "task-1"), {
      now: 3_000,
    });

    expect(state.subagents.items[0]?.status).toBe("completed");
    expect(state.subagents.items[0]?.activeSubagents).toBe(0);
    expect(state.subagents.batchStatus).toBe("completed");
  });

  it("still completes a synchronous task from its tool-end", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      taskStart("task-1", "executor", "Sync run"),
      { now: 1_000 },
    );
    state = reduceEnvironmentPanelState(state, taskEnd("task-1", false), { now: 2_000 });

    expect(state.subagents.items[0]?.status).toBe("completed");
    expect(state.subagents.items[0]?.completedAt).toBe(2_000);
    expect(state.subagents.batchStatus).toBe("completed");
    expect(state.subagents.hideAt).toBe(12_000);
  });

  it("ignores lifecycle events without a parent tool call", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      subagentLifecycle("sa-1", "started"),
      { now: 1_000 },
    );

    expect(state).toEqual(createInitialEnvironmentPanelState());
  });

  // --- Todo reducer tests (SDK-aligned) ---

  it("op:init creates a round with flattened items all in started status", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec", "Write tests"] },
        { phase: "Implementation", items: ["Build the feature"] },
      ]),
      { now: 1_000 },
    );

    expect(state.todoRound).not.toBeNull();
    expect(state.todoRound?.roundId).toBe("todo-1");
    expect(state.todoRound?.items).toEqual([
      { id: "read-the-spec", step: "Read the spec", status: "started", phase: "Setup" },
      { id: "write-tests", step: "Write tests", status: "started", phase: "Setup" },
      { id: "build-the-feature", step: "Build the feature", status: "started", phase: "Implementation" },
    ]);
  });

  it("op:init with empty list is a no-op", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", []),
      { now: 1_000 },
    );

    expect(state.todoRound).toBeNull();
  });

  it("op:init then op:start and op:done update status correctly", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec", "Write tests"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoOp("todo-2", "start", "Read the spec"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items[0].status).toBe("in_progress");
    expect(state.todoRound?.items[1].status).toBe("started");

    state = reduceEnvironmentPanelState(
      state,
      todoOp("todo-3", "done", "Read the spec"),
      { now: 3_000 },
    );

    expect(state.todoRound?.items[0].status).toBe("completed");
    expect(state.todoRound?.items[1].status).toBe("started");
  });

  it("second op:init replaces the round entirely", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Phase A", items: ["Read the spec"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoInit("todo-2", [
        { phase: "Phase B", items: ["Style the panel", "Write tests"] },
      ]),
      { now: 2_000 },
    );

    expect(state.todoRound?.roundId).toBe("todo-2");
    expect(state.todoRound?.items).toEqual([
      { id: "style-the-panel", step: "Style the panel", status: "started", phase: "Phase B" },
      { id: "write-tests", step: "Write tests", status: "started", phase: "Phase B" },
    ]);
  });

  it("op:append adds items as started to the existing round", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoAppend("todo-2", ["Write tests", "Build the feature"]),
      { now: 2_000 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "read-the-spec", step: "Read the spec", status: "started", phase: "Setup" },
      { id: "write-tests", step: "Write tests", status: "started", phase: undefined },
      { id: "build-the-feature", step: "Build the feature", status: "started", phase: undefined },
    ]);
  });

  it("op:append with no existing round creates a new round with default phase", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoAppend("todo-1", ["Write tests", "Build the feature"]),
      { now: 1_000 },
    );

    expect(state.todoRound).not.toBeNull();
    expect(state.todoRound?.roundId).toBe("todo-1");
    expect(state.todoRound?.items).toEqual([
      { id: "write-tests", step: "Write tests", status: "started", phase: "Tasks" },
      { id: "build-the-feature", step: "Build the feature", status: "started", phase: "Tasks" },
    ]);
  });

  it("op:rm removes the matching item by task name", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec", "Write tests", "Build the feature"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoOp("todo-2", "rm", "Write tests"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "read-the-spec", step: "Read the spec", status: "started", phase: "Setup" },
      { id: "build-the-feature", step: "Build the feature", status: "started", phase: "Setup" },
    ]);
  });

  it("op:drop removes all items from the specified phase", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec", "Write tests"] },
        { phase: "Implementation", items: ["Build the feature", "Write more tests"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoDrop("todo-2", "Setup"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "build-the-feature", step: "Build the feature", status: "started", phase: "Implementation" },
      { id: "write-more-tests", step: "Write more tests", status: "started", phase: "Implementation" },
    ]);
  });

  it("op:start and op:done with no matching item are no-ops", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoOp("todo-2", "start", "Nonexistent task"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items[0].status).toBe("started");

    state = reduceEnvironmentPanelState(
      state,
      todoOp("todo-3", "done", "Nonexistent task"),
      { now: 3_000 },
    );

    expect(state.todoRound?.items[0].status).toBe("started");
  });

  it("op:view is a no-op", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec"] },
      ]),
      { now: 1_000 },
    );

    const afterView = reduceEnvironmentPanelState(
      state,
      {
        type: "tool-start",
        toolName: "todo",
        toolCallId: "todo-2",
        args: { op: "view" },
      },
      { now: 2_000 },
    );

    expect(afterView.todoRound).toEqual(state.todoRound);
  });

  it("op:append with phase tags new items and op:drop removes them", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoAppend("todo-2", ["Write tests"], "Setup"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "read-the-spec", step: "Read the spec", status: "started", phase: "Setup" },
      { id: "write-tests", step: "Write tests", status: "started", phase: "Setup" },
    ]);

    state = reduceEnvironmentPanelState(
      state,
      todoDrop("todo-3", "Setup"),
      { now: 3_000 },
    );

    expect(state.todoRound?.items).toEqual([]);
  });

  it("op:done with explicit phase only completes the matching phase item", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Write tests"] },
        { phase: "Implementation", items: ["Write tests"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoOpWithPhase("todo-2", "done", "Write tests", "Setup"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "write-tests", step: "Write tests", status: "completed", phase: "Setup" },
      { id: "write-tests", step: "Write tests", status: "started", phase: "Implementation" },
    ]);
  });

  it("op:done without phase completes all items with matching text", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Write tests"] },
        { phase: "Implementation", items: ["Write tests"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoOp("todo-2", "done", "Write tests"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "write-tests", step: "Write tests", status: "completed", phase: "Setup" },
      { id: "write-tests", step: "Write tests", status: "completed", phase: "Implementation" },
    ]);
  });

  it("collapses todo lists after five visible rows", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Steps", items: ["One", "Two", "Three", "Four", "Five", "Six"] },
      ]),
      { now: 1_000 },
    );

    expect(getCollapsedTodoView(state.todoRound)).toEqual({
      items: state.todoRound?.items.slice(0, 5) ?? [],
      hiddenCount: 1,
    });
  });

  it("syncs completed status from todo tool-end result phases", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec", "Write tests"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      todoOp("todo-2", "done", "Read the spec"),
      { now: 2_000 },
    );

    expect(state.todoRound?.items[0].status).toBe("completed");

    state = reduceEnvironmentPanelState(
      state,
      todoEnd("todo-2", {
        phases: [
          {
            name: "Setup",
            tasks: [
              { content: "Read the spec", status: "completed" },
              { content: "Write tests", status: "in_progress" },
            ],
          },
        ],
      }),
      { now: 2_500 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "read-the-spec", step: "Read the spec", status: "completed", phase: "Setup" },
      { id: "write-tests", step: "Write tests", status: "in_progress", phase: "Setup" },
    ]);
  });

  it("creates a todo round from tool-end phases when tool-start init was missed", () => {
    const state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoEnd("todo-1", {
        phases: [
          {
            name: "Tasks",
            tasks: [
              { content: "Read the spec", status: "pending" },
              { content: "Write tests", status: "pending" },
            ],
          },
        ],
      }),
      { now: 1_000 },
    );

    expect(state.todoRound).toEqual({
      roundId: "todo-1",
      expanded: false,
      items: [
        { id: "read-the-spec", step: "Read the spec", status: "started", phase: "Tasks" },
        { id: "write-tests", step: "Write tests", status: "started", phase: "Tasks" },
      ],
    });
  });

  it("op:done with phase completes every task in that phase", () => {
    let state = reduceEnvironmentPanelState(
      createInitialEnvironmentPanelState(),
      todoInit("todo-1", [
        { phase: "Setup", items: ["Read the spec", "Write tests"] },
        { phase: "Implementation", items: ["Build the feature"] },
      ]),
      { now: 1_000 },
    );

    state = reduceEnvironmentPanelState(
      state,
      {
        type: "tool-start",
        toolName: "todo",
        toolCallId: "todo-2",
        args: { op: "done", phase: "Setup" },
      },
      { now: 2_000 },
    );

    expect(state.todoRound?.items).toEqual([
      { id: "read-the-spec", step: "Read the spec", status: "completed", phase: "Setup" },
      { id: "write-tests", step: "Write tests", status: "completed", phase: "Setup" },
      { id: "build-the-feature", step: "Build the feature", status: "started", phase: "Implementation" },
    ]);
  });
});

describe("environment panel injected sessions", () => {
  it("appends a new record for an unseen sessionFile", () => {
    const state = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ id: "inj-1" }),
    );

    expect(state.injectedSessions).toEqual([injectedSession({ id: "inj-1" })]);
  });

  it("keeps the original record when the same sessionFile is injecting or injected", () => {
    const injecting = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ id: "inj-1", injectedAt: 1_000 }),
    );
    const duplicateWhileInjecting = addInjectedSession(
      injecting,
      injectedSession({ id: "inj-2", injectedAt: 2_000 }),
    );
    expect(duplicateWhileInjecting.injectedSessions).toEqual([
      injectedSession({ id: "inj-1", injectedAt: 1_000 }),
    ]);

    const injected = updateInjectedSession(injecting, "inj-1", {
      status: "injected",
      summary: "done",
    });
    const duplicateWhileInjected = addInjectedSession(
      injected,
      injectedSession({ id: "inj-3", injectedAt: 3_000 }),
    );
    expect(duplicateWhileInjected.injectedSessions).toHaveLength(1);
    expect(duplicateWhileInjected.injectedSessions[0]).toMatchObject({
      id: "inj-1",
      status: "injected",
      summary: "done",
    });
  });

  it("replaces an error record with the new injecting record for the same sessionFile", () => {
    const failed = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ id: "inj-1", status: "error", error: "boom" }),
    );

    const retried = addInjectedSession(
      failed,
      injectedSession({ id: "inj-2", injectedAt: 2_000, status: "injecting" }),
    );

    expect(retried.injectedSessions).toEqual([
      injectedSession({ id: "inj-2", injectedAt: 2_000, status: "injecting" }),
    ]);
  });

  it("transitions injecting → injected with summary/sessionTitle and clears any error", () => {
    let state = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ id: "inj-1", status: "error", error: "stale", summary: "old" }),
    );

    state = updateInjectedSession(state, "inj-1", {
      status: "injected",
      summary: "new summary",
      sessionTitle: "Renamed title",
    });

    expect(state.injectedSessions[0]).toEqual({
      id: "inj-1",
      sessionFile: "/tmp/project-a/session-1.jsonl",
      sessionTitle: "Renamed title",
      focus: null,
      summary: "new summary",
      injectedAt: 1_000,
      status: "injected",
    });
  });

  it("transitions injecting → error with the reason and keeps the existing summary", () => {
    let state = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ id: "inj-1", summary: "partial" }),
    );

    state = updateInjectedSession(state, "inj-1", { status: "error", error: "IPC failed" });

    expect(state.injectedSessions[0]).toMatchObject({
      status: "error",
      error: "IPC failed",
      summary: "partial",
    });
  });

  it("returns the same state when updating an unknown id", () => {
    const state = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ id: "inj-1" }),
    );

    expect(updateInjectedSession(state, "missing", { status: "error" })).toBe(state);
  });

  it("removes only the targeted record", () => {
    let state = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ id: "inj-1" }),
    );
    state = addInjectedSession(
      state,
      injectedSession({ id: "inj-2", sessionFile: "/tmp/project-a/session-2.jsonl" }),
    );

    const removed = removeInjectedSession(state, "inj-1");

    expect(removed.injectedSessions).toEqual([
      injectedSession({ id: "inj-2", sessionFile: "/tmp/project-a/session-2.jsonl" }),
    ]);
    expect(removeInjectedSession(state, "missing")).toBe(state);
  });

  it("reports injecting and injected as injected, error as not injected", () => {
    const file = "/tmp/project-a/session-1.jsonl";
    const injecting = addInjectedSession(
      createInitialEnvironmentPanelState(),
      injectedSession({ status: "injecting" }),
    );
    expect(isSessionInjected(injecting, file)).toBe(true);

    const injected = updateInjectedSession(injecting, "inj-1", { status: "injected" });
    expect(isSessionInjected(injected, file)).toBe(true);

    const failed = updateInjectedSession(injecting, "inj-1", {
      status: "error",
      error: "nope",
    });
    expect(isSessionInjected(failed, file)).toBe(false);
    expect(isSessionInjected(failed, "/tmp/project-a/other.jsonl")).toBe(false);
  });

  it("shows all items at the 3-item boundary and collapses the fourth behind hiddenCount", () => {
    const items = [1, 2, 3, 4].map((index) =>
      injectedSession({
        id: `inj-${index}`,
        sessionFile: `/tmp/project-a/session-${index}.jsonl`,
      }),
    );

    expect(getCollapsedInjectedView(items.slice(0, 3), false)).toEqual({
      items: items.slice(0, 3),
      hiddenCount: 0,
    });
    expect(getCollapsedInjectedView(items, false)).toEqual({
      items: items.slice(0, 3),
      hiddenCount: 1,
    });
    expect(getCollapsedInjectedView(items, true)).toEqual({ items, hiddenCount: 0 });
  });

  it("restores a session-context-injected event and dedupes by sessionFile", () => {
    const restored = injectedSession({ id: "inj-1", status: "injected", summary: "restored" });
    const event: RuntimeEvent = {
      type: "session-context-injected",
      injectedSession: restored,
    };

    let state = reduceEnvironmentPanelState(createInitialEnvironmentPanelState(), event, {
      now: 1_000,
    });
    expect(state.injectedSessions).toEqual([restored]);

    state = reduceEnvironmentPanelState(
      state,
      {
        type: "session-context-injected",
        injectedSession: injectedSession({ id: "inj-2", status: "injected", summary: "dupe" }),
      },
      { now: 2_000 },
    );
    expect(state.injectedSessions).toEqual([restored]);
  });
});

// --- Test helpers ---

function injectedSession(overrides: Partial<InjectedSession> = {}): InjectedSession {
  return {
    id: "inj-1",
    sessionFile: "/tmp/project-a/session-1.jsonl",
    sessionTitle: "Session 1",
    focus: null,
    summary: "",
    injectedAt: 1_000,
    status: "injecting",
    ...overrides,
  };
}

function taskStart(toolCallId: string, subagentName: string, prompt: string): RuntimeEvent {
  return {
    type: "tool-start",
    toolName: "task",
    toolCallId,
    args: {
      subagent_type: subagentName,
      prompt,
    },
  };
}

function taskEnd(toolCallId: string, isError: boolean, background = false): RuntimeEvent {
  return {
    type: "tool-end",
    toolName: "task",
    toolCallId,
    isError,
    ...(background ? { background: true } : {}),
  };
}

function subagentLifecycle(
  subagentId: string,
  status: "started" | "completed" | "failed" | "aborted",
  parentToolCallId?: string,
  agent = "explore",
  description?: string,
): RuntimeEvent {
  return {
    type: "subagent-lifecycle",
    subagentId,
    status,
    agent,
    ...(parentToolCallId != null ? { parentToolCallId } : {}),
    ...(description != null ? { description } : {}),
    index: 0,
  };
}

function todoInit(
  toolCallId: string,
  list: Array<{ phase: string; items: string[] }>,
): RuntimeEvent {
  return {
    type: "tool-start",
    toolName: "todo",
    toolCallId,
    args: { op: "init", list },
  };
}

function todoOp(
  toolCallId: string,
  op: "start" | "done" | "rm",
  task: string,
): RuntimeEvent {
  return {
    type: "tool-start",
    toolName: "todo",
    toolCallId,
    args: { op, task },
  };
}

function todoOpWithPhase(
  toolCallId: string,
  op: "start" | "done" | "rm",
  task: string,
  phase: string,
): RuntimeEvent {
  return {
    type: "tool-start",
    toolName: "todo",
    toolCallId,
    args: { op, task, phase },
  };
}

function todoAppend(toolCallId: string, items: string[], phase?: string): RuntimeEvent {
  return {
    type: "tool-start",
    toolName: "todo",
    toolCallId,
    args: { op: "append", items, ...(phase != null ? { phase } : {}) },
  };
}

function todoDrop(toolCallId: string, phase: string): RuntimeEvent {
  return {
    type: "tool-start",
    toolName: "todo",
    toolCallId,
    args: { op: "drop", phase },
  };
}

function todoEnd(
  toolCallId: string,
  details: {
    phases: Array<{
      name: string;
      tasks: Array<{ content: string; status: string }>;
    }>;
  },
): RuntimeEvent {
  return {
    type: "tool-end",
    toolName: "todo",
    toolCallId,
    isError: false,
    result: { details },
  };
}
