// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitDiffEmptyState } from "./GitDiffEmptyState";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("GitDiffEmptyState", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders the pixel robot and accessible hidden illustration", async () => {
    await act(async () => {
      root.render(
        <GitDiffEmptyState kind="no-changes">No changes</GitDiffEmptyState>,
      );
    });

    const state = container.querySelector(".git-diff-empty-state");
    expect(state).not.toBeNull();
    const svg = state!.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute("aria-hidden")).toBe("true");
    expect(svg!.getAttribute("shape-rendering")).toBe("crispEdges");
    expect(state!.textContent).toContain("No changes");
  });

  it("wires the retry action for unavailable Git", async () => {
    const retry = vi.fn();
    await act(async () => {
      root.render(
        <GitDiffEmptyState kind="unavailable" onRetry={retry} retryLabel="Retry">
          Unable to load Git changes
        </GitDiffEmptyState>,
      );
    });

    const button = container.querySelector("button");
    expect(button?.textContent).toBe("Retry");
    await act(async () => button?.click());
    expect(retry).toHaveBeenCalledOnce();
  });
});
