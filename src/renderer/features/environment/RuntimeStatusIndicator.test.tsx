// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRuntimeStatusPresentation, RuntimeStatusIndicator } from "./RuntimeStatusIndicator";
import type { RuntimeStatusInput } from "./RuntimeStatusIndicator";
import type { RuntimeState, AppPhase } from "@shared/contracts/ipc";

// Mock useT
vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

// Mock useChatStore — uses a mutable reference so tests can change state
// before each render.

const mockState: {
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  retryAttempt: number | null;
  retryMaxAttempts: number | null;
  lastError: string | null;
} = {
  runtimeState: "ready",
  appPhase: "ready",
  retryAttempt: null,
  retryMaxAttempts: null,
  lastError: null,
};

vi.mock("@renderer/features/chat/chat-store", () => ({
  useChatStore: (selector?: (s: typeof mockState) => unknown) =>
    selector ? selector(mockState) : mockState,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function baseInput(overrides: Partial<RuntimeStatusInput> = {}): RuntimeStatusInput {
  return {
    runtimeState: "ready",
    appPhase: "ready",
    retryAttempt: null,
    retryMaxAttempts: null,
    ...overrides,
  };
}

// ── Pure function tests ──────────────────────────────────────────────────────

describe("getRuntimeStatusPresentation", () => {
  it("ready → success tone, no spinner, not interactive", () => {
    const p = getRuntimeStatusPresentation(baseInput());
    expect(p.tone).toBe("success");
    expect(p.showSpinner).toBe(false);
    expect(p.interactive).toBe(false);
  });

  it("streaming → accent tone, spinner, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "streaming" }),
    );
    expect(p.tone).toBe("accent");
    expect(p.showSpinner).toBe(true);
    expect(p.interactive).toBe(false);
  });

  it("retrying with counts → accent tone, spinner, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "retrying", retryAttempt: 2, retryMaxAttempts: 5 }),
    );
    expect(p.tone).toBe("accent");
    expect(p.showSpinner).toBe(true);
    expect(p.interactive).toBe(false);
    expect(p.labelKey).toContain("2/5");
  });

  it("retrying without counts → accent tone, spinner, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "retrying" }),
    );
    expect(p.tone).toBe("accent");
    expect(p.showSpinner).toBe(true);
    expect(p.interactive).toBe(false);
  });

  it("awaiting-approval → warn tone, no spinner, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "awaiting-approval" }),
    );
    expect(p.tone).toBe("warn");
    expect(p.showSpinner).toBe(false);
    expect(p.interactive).toBe(false);
  });

  it("error runtimeState → danger tone, interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "error" }),
    );
    expect(p.tone).toBe("danger");
    expect(p.showSpinner).toBe(false);
    expect(p.interactive).toBe(true);
  });

  it("runtime-error appPhase → danger tone, interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ appPhase: "runtime-error" }),
    );
    expect(p.tone).toBe("danger");
    expect(p.interactive).toBe(true);
  });

  it("restore-failed appPhase → danger tone, interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ appPhase: "restore-failed" }),
    );
    expect(p.tone).toBe("danger");
    expect(p.interactive).toBe(true);
    expect(p.labelKey).toBe("恢复失败");
  });

  it("runtime-initializing → accent tone, spinner, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ appPhase: "runtime-initializing" }),
    );
    expect(p.tone).toBe("accent");
    expect(p.showSpinner).toBe(true);
    expect(p.interactive).toBe(false);
  });

  it("session-restoring → accent tone, spinner, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ appPhase: "session-restoring" }),
    );
    expect(p.tone).toBe("accent");
    expect(p.showSpinner).toBe(true);
    expect(p.interactive).toBe(false);
  });

  it("project-unselected → muted tone, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "idle", appPhase: "project-unselected" }),
    );
    expect(p.tone).toBe("muted");
    expect(p.showSpinner).toBe(false);
    expect(p.interactive).toBe(false);
  });

  it("provider-not-configured → muted tone, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "idle", appPhase: "provider-not-configured" }),
    );
    expect(p.tone).toBe("muted");
    expect(p.showSpinner).toBe(false);
    expect(p.interactive).toBe(false);
  });

  it("idle → muted tone, not interactive", () => {
    const p = getRuntimeStatusPresentation(
      baseInput({ runtimeState: "idle", appPhase: "ready" }),
    );
    expect(p.tone).toBe("muted");
    expect(p.showSpinner).toBe(false);
    expect(p.interactive).toBe(false);
  });
});

// ── Component tests ──────────────────────────────────────────────────────────

describe("RuntimeStatusIndicator", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    // Reset mock state to ready
    Object.assign(mockState, {
      runtimeState: "ready",
      appPhase: "ready",
      retryAttempt: null,
      retryMaxAttempts: null,
      lastError: null,
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = "";
  });

  function setState(overrides: Partial<typeof mockState>) {
    Object.assign(mockState, overrides);
  }

  it("renders with success tone for ready state", () => {
    setState({ runtimeState: "ready", appPhase: "ready" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    const el = document.querySelector(".runtime-status-indicator");
    expect(el).not.toBeNull();
    expect(el!.getAttribute("data-tone")).toBe("success");
    expect(el!.getAttribute("role")).toBe("status");
    expect(el!.getAttribute("aria-live")).toBe("polite");
  });

  it("renders spinner for streaming state", () => {
    setState({ runtimeState: "streaming", appPhase: "ready" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    expect(document.querySelector(".runtime-status-spinner")).not.toBeNull();
    expect(document.querySelector(".runtime-status-dot")).toBeNull();
  });

  it("renders dot (no spinner) for ready state", () => {
    setState({ runtimeState: "ready", appPhase: "ready" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    expect(document.querySelector(".runtime-status-dot")).not.toBeNull();
    expect(document.querySelector(".runtime-status-spinner")).toBeNull();
  });

  it("renders error state as a button with dialog aria attributes", () => {
    setState({ runtimeState: "error", appPhase: "runtime-error" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    const btn = document.querySelector(".runtime-status-indicator");
    expect(btn).not.toBeNull();
    expect(btn!.tagName).toBe("BUTTON");
    expect(btn!.getAttribute("aria-haspopup")).toBe("dialog");
    expect(btn!.getAttribute("aria-expanded")).toBe("false");
    expect(btn!.getAttribute("aria-controls")).toBe("runtime-error-popover");
    // Should NOT have role="status" when interactive
    expect(btn!.getAttribute("role")).toBeNull();
  });

  it("opens popover in document.body on error button click", () => {
    setState({ runtimeState: "error", appPhase: "runtime-error", lastError: "Something broke" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    const btn = document.querySelector<HTMLButtonElement>(".runtime-status-indicator")!;
    expect(document.querySelector(".runtime-error-popover")).toBeNull();

    act(() => {
      btn.click();
    });

    expect(document.querySelector(".runtime-error-popover")).not.toBeNull();
    expect(btn.getAttribute("aria-expanded")).toBe("true");
  });

  it("popover shows lastError text in the detail area", () => {
    setState({ runtimeState: "error", appPhase: "runtime-error", lastError: "Connection refused" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    const btn = document.querySelector<HTMLButtonElement>(".runtime-status-indicator")!;
    act(() => {
      btn.click();
    });

    const detail = document.querySelector(".runtime-error-popover-detail");
    expect(detail).not.toBeNull();
    expect(detail!.textContent).toBe("Connection refused");
  });

  it("popover shows fallback text when lastError is null", () => {
    setState({ runtimeState: "error", appPhase: "runtime-error", lastError: null });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    const btn = document.querySelector<HTMLButtonElement>(".runtime-status-indicator")!;
    act(() => {
      btn.click();
    });

    const detail = document.querySelector(".runtime-error-popover-detail");
    expect(detail).not.toBeNull();
    // useT mock returns the key, so "status.errorDetailUnavailable" is the fallback
    expect(detail!.textContent).toBe("status.errorDetailUnavailable");
  });

  it("Escape key closes the popover", () => {
    setState({ runtimeState: "error", appPhase: "runtime-error", lastError: "err" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    const btn = document.querySelector<HTMLButtonElement>(".runtime-status-indicator")!;
    act(() => {
      btn.click();
    });
    expect(document.querySelector(".runtime-error-popover")).not.toBeNull();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(document.querySelector(".runtime-error-popover")).toBeNull();
    expect(btn.getAttribute("aria-expanded")).toBe("false");
  });

  it("closes popover when state changes from error to ready", () => {
    setState({ runtimeState: "error", appPhase: "runtime-error", lastError: "err" });

    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    const btn = document.querySelector<HTMLButtonElement>(".runtime-status-indicator")!;
    act(() => {
      btn.click();
    });
    expect(document.querySelector(".runtime-error-popover")).not.toBeNull();

    // Change to ready state — the component re-renders, and the auto-close
    // effect removes the popover.
    setState({ runtimeState: "ready", appPhase: "ready", lastError: null });
    act(() => {
      root.render(<RuntimeStatusIndicator />);
    });

    expect(document.querySelector(".runtime-error-popover")).toBeNull();
  });
});
