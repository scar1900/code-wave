import { describe, expect, it } from "vitest";
import {
  CONVERSATION_MIN_WIDTH,
  LEFT_SIDEBAR_COLLAPSE_BELOW,
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  RIGHT_INSPECTOR_MIN_WIDTH,
  applyLeftSidebarDrag,
  applyRightInspectorDrag,
  conversationMinForSendRow,
  leftSidebarRestoreWidth,
  rightInspectorMaxWidth,
} from "./session-column-layout";

describe("applyLeftSidebarDrag", () => {
  it("collapses once the pointer width drops below half of the max", () => {
    expect(LEFT_SIDEBAR_COLLAPSE_BELOW).toBe(LEFT_SIDEBAR_MAX_WIDTH / 2);
    expect(applyLeftSidebarDrag(LEFT_SIDEBAR_COLLAPSE_BELOW - 1)).toEqual({
      action: "collapse",
    });
    expect(applyLeftSidebarDrag(Number.NaN)).toEqual({ action: "collapse" });
  });

  it("keeps a width between the collapse threshold and the max", () => {
    expect(applyLeftSidebarDrag(LEFT_SIDEBAR_COLLAPSE_BELOW)).toEqual({
      action: "resize",
      width: LEFT_SIDEBAR_COLLAPSE_BELOW,
    });
    expect(applyLeftSidebarDrag(LEFT_SIDEBAR_DEFAULT_WIDTH)).toEqual({
      action: "resize",
      width: LEFT_SIDEBAR_DEFAULT_WIDTH,
    });
    expect(applyLeftSidebarDrag(LEFT_SIDEBAR_MAX_WIDTH + 80)).toEqual({
      action: "resize",
      width: LEFT_SIDEBAR_MAX_WIDTH,
    });
  });
});

describe("leftSidebarRestoreWidth", () => {
  it("opens at least to the default width and keeps a wider size", () => {
    expect(leftSidebarRestoreWidth(LEFT_SIDEBAR_COLLAPSE_BELOW)).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH);
    expect(leftSidebarRestoreWidth(0)).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH);
    expect(leftSidebarRestoreWidth(Number.NaN)).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH);
    expect(leftSidebarRestoreWidth(300)).toBe(300);
    expect(leftSidebarRestoreWidth(LEFT_SIDEBAR_MAX_WIDTH + 40)).toBe(LEFT_SIDEBAR_MAX_WIDTH);
  });
});

describe("conversationMinForSendRow", () => {
  it("stops where the send button is still on the first row", () => {
    // Main is 800. Selectors stay at 360. The hint is 40, the send cluster is
    // 120, and 80px is still free. Only 40 + 80 can go, so the floor is
    // 800 - 120 + 8.
    expect(conversationMinForSendRow({
      mainWidth: 800,
      actionsInnerWidth: 624,
      selectorsWidth: 360,
      metaWidth: 40,
      primaryWidth: 120,
      gap: 12,
      wrapped: false,
    })).toBe(688);
  });

  it("grows the floor when the send button has already wrapped", () => {
    expect(conversationMinForSendRow({
      mainWidth: 320,
      actionsInnerWidth: 280,
      selectorsWidth: 200,
      metaWidth: 0,
      primaryWidth: 120,
      gap: 12,
      wrapped: true,
    })).toBe(452);
  });
});

describe("applyRightInspectorDrag", () => {
  const wideWindow = 1600;
  const leftWidth = LEFT_SIDEBAR_DEFAULT_WIDTH;

  it("clamps into the min and the conversation floor, and never collapses", () => {
    const max = rightInspectorMaxWidth(wideWindow, leftWidth);
    expect(max).toBe(wideWindow - leftWidth - CONVERSATION_MIN_WIDTH);
    expect(max).toBeGreaterThan(900);
    expect(applyRightInspectorDrag(100, wideWindow, leftWidth)).toBe(RIGHT_INSPECTOR_MIN_WIDTH);
    expect(applyRightInspectorDrag(0, wideWindow, leftWidth)).toBe(RIGHT_INSPECTOR_MIN_WIDTH);
    expect(applyRightInspectorDrag(420, wideWindow, leftWidth)).toBe(420);
    expect(applyRightInspectorDrag(900, wideWindow, leftWidth)).toBe(900);
    expect(applyRightInspectorDrag(max + 400, wideWindow, leftWidth)).toBe(max);
    expect(applyRightInspectorDrag(Number.NaN, wideWindow, leftWidth)).toBe(
      RIGHT_INSPECTOR_MIN_WIDTH,
    );
  });

  it("shrinks the max so the conversation column keeps its minimum", () => {
    const windowWidth = leftWidth + CONVERSATION_MIN_WIDTH + 300;
    expect(applyRightInspectorDrag(500, windowWidth, leftWidth)).toBe(300);
    expect(applyRightInspectorDrag(100, windowWidth, leftWidth)).toBe(280);
  });

  it("gives the inspector the leftover room when that room is below the usual min", () => {
    const windowWidth = leftWidth + CONVERSATION_MIN_WIDTH + 160;
    expect(applyRightInspectorDrag(400, windowWidth, leftWidth)).toBe(160);
    expect(applyRightInspectorDrag(40, windowWidth, leftWidth)).toBe(160);
  });

  it("keeps the inspector visible after resizing from a wide window with long model labels", () => {
    expect(applyRightInspectorDrag(640, 980, 320, 900)).toBe(280);
  });

  it("uses a collapsed left sidebar as zero width when measuring the room", () => {
    const max = rightInspectorMaxWidth(wideWindow, 0);
    expect(max).toBe(wideWindow - CONVERSATION_MIN_WIDTH);
    expect(applyRightInspectorDrag(max + 200, wideWindow, 0)).toBe(max);
  });
});
