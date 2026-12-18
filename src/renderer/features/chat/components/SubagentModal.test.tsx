// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SubagentModal } from "./SubagentModal";
import { useChatStore } from "../chat-store";
import {
  createInitialTimeline,
  reduceTimeline,
} from "../runtime-event-reducer";
import type { TimelineItem } from "../conversation-timeline";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/** Drive the real reducer: lifecycle started + running progress. */
function buildSubagentTimeline(context: {
  contextTokens?: number;
  contextWindow?: number;
}): TimelineItem[] {
  let timeline = createInitialTimeline();
  timeline = reduceTimeline(timeline, {
    type: "subagent-lifecycle",
    subagentId: "sa1",
    status: "started",
    agent: "scout",
    parentToolCallId: "call_1",
    index: 0,
    description: "Read sources",
  });
  timeline = reduceTimeline(timeline, {
    type: "subagent-progress",
    subagentId: "sa1",
    agent: "scout",
    parentToolCallId: "call_1",
    index: 0,
    status: "running",
    task: "Read sources",
    toolCount: 0,
    requests: 0,
    tokens: 0,
    ...context,
  });
  return timeline;
}

describe("SubagentModal", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useChatStore.getState().resetMessages();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("shows the context usage percentage when progress has contextTokens/contextWindow", async () => {
    useChatStore.setState({
      activeSubagentId: "sa1",
      timeline: buildSubagentTimeline({
        contextTokens: 90000,
        contextWindow: 200000,
      }),
    });

    await act(async () => {
      root.render(<SubagentModal />);
    });

    expect(container.querySelector(".subagent-modal-context-usage")?.textContent).toBe("45%");
  });

  it("shows a placeholder when progress has no context usage data", async () => {
    useChatStore.setState({
      activeSubagentId: "sa1",
      timeline: buildSubagentTimeline({}),
    });

    await act(async () => {
      root.render(<SubagentModal />);
    });

    expect(container.querySelector(".subagent-modal-context-usage")?.textContent).toBe("--");
  });
});
