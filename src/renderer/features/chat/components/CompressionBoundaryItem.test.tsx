// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "../chat-store";
import { CompressionBoundaryItem } from "./CompressionBoundaryItem";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("CompressionBoundaryItem", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    useUiPreferencesStore.setState({ locale: "en-US" });
    useChatStore.setState({ activeSessionHandle: "test-handle", isCompressing: false });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        compressContext: vi.fn().mockResolvedValue({ ok: true }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders a line and compressing status while compression is in progress", async () => {
    await act(async () => {
      root.render(
        <CompressionBoundaryItem
          item={{
            kind: "compression-boundary",
            id: "boundary-1",
            status: "compressing",
            createdAt: 1,
          }}
        />,
      );
    });

    expect(container.querySelector(".compression-boundary-line")).not.toBeNull();
    expect(container.textContent).toMatch(/compressing/i);
  });

  it("renders an error message and retry button after compression fails", async () => {
    await act(async () => {
      root.render(
        <CompressionBoundaryItem
          item={{
            kind: "compression-boundary",
            id: "boundary-1",
            status: "failed",
            errorMessage: "Request timed out",
            createdAt: 1,
          }}
        />,
      );
    });

    expect(container.textContent).toContain("Compression failed: Request timed out");
    expect(container.querySelector(".compression-boundary-retry")).not.toBeNull();
  });

  it("renders only the line after compression completes", async () => {
    await act(async () => {
      root.render(
        <CompressionBoundaryItem
          item={{
            kind: "compression-boundary",
            id: "boundary-1",
            status: "completed",
            createdAt: 1,
          }}
        />,
      );
    });

    expect(container.querySelector(".compression-boundary-line")).not.toBeNull();
    expect(container.querySelector(".compression-boundary-status")).toBeNull();
  });

  it("retries compression when the retry button is clicked", async () => {
    await act(async () => {
      root.render(
        <CompressionBoundaryItem
          item={{
            kind: "compression-boundary",
            id: "boundary-1",
            status: "failed",
            createdAt: 1,
          }}
        />,
      );
    });

    const retryButton = container.querySelector(
      ".compression-boundary-retry",
    ) as HTMLButtonElement;

    await act(async () => {
      retryButton.click();
    });

    expect(window.codeWave.compressContext).toHaveBeenCalledOnce();
  });

  it("disables retry while another compression is in progress", async () => {
    useChatStore.setState({ isCompressing: true });

    await act(async () => {
      root.render(
        <CompressionBoundaryItem
          item={{
            kind: "compression-boundary",
            id: "boundary-1",
            status: "failed",
            createdAt: 1,
          }}
        />,
      );
    });

    expect(
      container.querySelector(".compression-boundary-retry"),
    ).toHaveProperty("disabled", true);
  });
});
