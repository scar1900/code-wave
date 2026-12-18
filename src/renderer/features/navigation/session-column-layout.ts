import { create } from "zustand";

export const LEFT_SIDEBAR_DEFAULT_WIDTH = 260;
export const LEFT_SIDEBAR_MAX_WIDTH = 320;
export const LEFT_SIDEBAR_COLLAPSE_BELOW = LEFT_SIDEBAR_MAX_WIDTH / 2;
export const RIGHT_INSPECTOR_DEFAULT_WIDTH = 640;
export const RIGHT_INSPECTOR_MIN_WIDTH = 280;
/**
 * Floor used before the composer row is measured. The live limit is wider:
 * the conversation stays just wide enough that the send button does not wrap.
 */
export const CONVERSATION_MIN_WIDTH = 320;
const SEND_ROW_BUFFER = 8;

export type LeftDragResult =
  | { action: "resize"; width: number }
  | { action: "collapse" };

/**
 * Width to use when the sidebar is opened again. A drag that ends in collapse
 * leaves a width near the threshold; the button should bring back at least the
 * normal sidebar, while a wider manual size is kept.
 */
export function leftSidebarRestoreWidth(storedWidth: number): number {
  if (!Number.isFinite(storedWidth) || storedWidth < LEFT_SIDEBAR_DEFAULT_WIDTH) {
    return LEFT_SIDEBAR_DEFAULT_WIDTH;
  }
  return Math.min(storedWidth, LEFT_SIDEBAR_MAX_WIDTH);
}

/** Follow the pointer until the width drops below half of the left max, then collapse. */
export function applyLeftSidebarDrag(pointerWidth: number): LeftDragResult {
  if (!Number.isFinite(pointerWidth) || pointerWidth < LEFT_SIDEBAR_COLLAPSE_BELOW) {
    return { action: "collapse" };
  }
  return {
    action: "resize",
    width: Math.min(LEFT_SIDEBAR_MAX_WIDTH, pointerWidth),
  };
}

/** Widest the inspector can be while the conversation column stays readable. */
export function rightInspectorMaxWidth(
  windowWidth: number,
  leftWidth: number,
  conversationMin = CONVERSATION_MIN_WIDTH,
): number {
  const available = windowWidth - Math.max(0, leftWidth);
  // A wide model picker or a stale measurement after resize must not make
  // the inspector disappear. Allow the action row to wrap before that point.
  const floor = Math.max(CONVERSATION_MIN_WIDTH, Math.min(conversationMin, available - RIGHT_INSPECTOR_MIN_WIDTH));
  return Math.max(0, available - floor);
}

/**
 * Minimum conversation width that keeps the send button on the composer's
 * first action row. Only the hint and unused space can go. The selector
 * controls stay on that row; shrinking them wraps the send button first.
 */
export function conversationMinForSendRow(input: {
  mainWidth: number;
  actionsInnerWidth: number;
  selectorsWidth: number;
  metaWidth: number;
  primaryWidth: number;
  gap: number;
  wrapped: boolean;
}): number {
  if (input.wrapped) {
    return Math.ceil(input.mainWidth + input.primaryWidth + input.gap);
  }
  const free =
    input.actionsInnerWidth -
    input.selectorsWidth -
    input.metaWidth -
    input.primaryWidth -
    input.gap * 2;
  const shrink = Math.max(0, free) + input.metaWidth;
  return Math.ceil(input.mainWidth - shrink + SEND_ROW_BUFFER);
}

/**
 * Read the conversation width at which the send button is still on one line.
 * Returns null when the composer is not on screen.
 */
export function readConversationMinWidth(): number | null {
  if (typeof document === "undefined") return null;
  const main = document.querySelector(".composer");
  const actions = document.querySelector(".composer-actions");
  const primary = actions?.querySelector(".composer-primary-actions");
  if (
    !(main instanceof HTMLElement) ||
    !(actions instanceof HTMLElement) ||
    !(primary instanceof HTMLElement)
  ) {
    return null;
  }
  const selectors = actions.querySelector(".composer-selectors");
  const meta = actions.querySelector(".composer-meta");
  const style = getComputedStyle(actions);
  const gap = Number.parseFloat(style.columnGap || style.gap) || 0;
  const padding =
    (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  // A wrapped row is a bad sample: folding that width back into the limit
  // makes the edge jump. Keep the last unwrapped measurement instead.
  if (!actions.clientWidth || primary.getBoundingClientRect().top >= actions.getBoundingClientRect().top + primary.offsetHeight) return null;
  return Math.max(
    CONVERSATION_MIN_WIDTH,
    conversationMinForSendRow({
      mainWidth: main.getBoundingClientRect().width,
      actionsInnerWidth: actions.clientWidth - padding,
      selectorsWidth: selectors instanceof HTMLElement ? selectors.offsetWidth : 0,
      metaWidth: meta instanceof HTMLElement ? meta.offsetWidth : 0,
      primaryWidth: primary.offsetWidth,
      gap,
      wrapped: false,
    }),
  );
}

/**
 * Clamp the inspector between its min and the room left for the conversation.
 * There is no fixed pixel cap. The conversation floor keeps the send button
 * on one line. Never collapses.
 */
export function applyRightInspectorDrag(
  pointerWidth: number,
  windowWidth: number,
  leftWidth: number,
  conversationMin = CONVERSATION_MIN_WIDTH,
): number {
  const max = rightInspectorMaxWidth(windowWidth, leftWidth, conversationMin);
  const min = Math.min(RIGHT_INSPECTOR_MIN_WIDTH, max);
  if (!Number.isFinite(pointerWidth)) return min;
  return Math.min(max, Math.max(min, pointerWidth));
}

type SessionColumnLayoutState = {
  leftOpen: boolean;
  /** Width restored the next time the left sidebar opens. */
  leftWidth: number;
  /** Width currently painted, including 0 while collapsed. */
  leftRenderedWidth: number;
  leftAnimating: boolean;
  rightWidth: number;
  /** Live floor so the composer send button stays on one line. */
  conversationMinWidth: number;
  /** While true, the send-row floor stays at the value captured on pointer down. */
  rightResizing: boolean;
  collapseLeft: () => void;
  expandLeft: () => void;
  toggleLeft: () => void;
  finishLeftAnimation: () => void;
  rememberLeftWidth: (width: number) => void;
  setRightWidth: (width: number) => void;
  setConversationMinWidth: (width: number) => void;
  setRightResizing: (resizing: boolean) => void;
  reclampRight: (windowWidth: number) => void;
};

export const useSessionColumnLayout = create<SessionColumnLayoutState>((set, get) => {
  let generation = 0;
  // The transition class has to be painted before the width changes, or the
  // browser drops the animation. Two frames guarantee that paint happened.
  const afterPaint = (callback: () => void) => {
    if (typeof requestAnimationFrame !== "function") {
      callback();
      return;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(callback);
    });
  };

  return {
    leftOpen: true,
    leftWidth: LEFT_SIDEBAR_DEFAULT_WIDTH,
    leftRenderedWidth: LEFT_SIDEBAR_DEFAULT_WIDTH,
    leftAnimating: false,
    rightWidth: RIGHT_INSPECTOR_DEFAULT_WIDTH,
    conversationMinWidth: CONVERSATION_MIN_WIDTH,
    rightResizing: false,

    collapseLeft: () => {
      const current = get();
      if (!current.leftOpen && current.leftRenderedWidth === 0) return;
      const gen = ++generation;
      set({ leftAnimating: true, leftWidth: leftSidebarRestoreWidth(current.leftWidth) });
      afterPaint(() => {
        if (gen !== generation) return;
        set({ leftOpen: false, leftRenderedWidth: 0 });
      });
    },

    expandLeft: () => {
      const current = get();
      if (current.leftOpen && current.leftRenderedWidth > 0 && !current.leftAnimating) return;
      const width = leftSidebarRestoreWidth(current.leftWidth);
      const gen = ++generation;
      set({ leftAnimating: true, leftOpen: true, leftWidth: width });
      afterPaint(() => {
        if (gen !== generation) return;
        set({ leftRenderedWidth: width });
      });
    },

    toggleLeft: () => {
      const current = get();
      if (current.leftOpen && current.leftRenderedWidth > 0) {
        get().collapseLeft();
      } else {
        get().expandLeft();
      }
    },

    finishLeftAnimation: () => set({ leftAnimating: false }),

    rememberLeftWidth: (width) => {
      generation += 1;
      set({
        leftWidth: width,
        leftRenderedWidth: width,
        leftOpen: true,
        leftAnimating: false,
      });
    },

    setRightWidth: (width) => set({ rightWidth: width }),

    setConversationMinWidth: (width) => {
      if (get().rightResizing) return;
      const next = Math.max(CONVERSATION_MIN_WIDTH, Math.round(width));
      if (next !== get().conversationMinWidth) set({ conversationMinWidth: next });
    },

    setRightResizing: (rightResizing) => set({ rightResizing }),

    reclampRight: (windowWidth) => {
      const state = get();
      const left = state.leftOpen ? state.leftRenderedWidth : 0;
      const next = applyRightInspectorDrag(
        state.rightWidth,
        windowWidth,
        left,
        state.conversationMinWidth,
      );
      if (next !== state.rightWidth) set({ rightWidth: next });
    },
  };
});
