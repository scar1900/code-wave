// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { PreviewWindow } from "./PreviewWindow";

vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/** The window.codeWave surface PreviewWindow may reach. */
type PreviewWindowCodeWave = {
  setWebPreviewBounds: Mock;
  setWebPreviewActive: Mock;
  setWebPreviewFullscreen: Mock;
  closeWebPreview: Mock;
};

/**
 * Lightweight ResizeObserver fake: records the observed element and lets a
 * test trigger the callback with empty entries — the component reads
 * getBoundingClientRect() itself, so entry payloads are irrelevant.
 */
class FakeResizeObserver {
  static last: FakeResizeObserver | null = null;
  readonly callback: ResizeObserverCallback;
  readonly observed: Element[] = [];
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.last = this;
  }
  observe(target: Element): void {
    this.observed.push(target);
  }
  unobserve(target: Element): void {
    const index = this.observed.indexOf(target);
    if (index !== -1) this.observed.splice(index, 1);
  }
  disconnect(): void {
    this.observed.length = 0;
  }
  takeRecords(): ResizeObserverEntry[] {
    return [];
  }
  trigger(): void {
    this.callback([], this);
  }
}

function makeRect(width: number, height: number, left = 0, top = 0): DOMRect {
  return {
    x: left,
    y: top,
    width,
    height,
    top,
    left,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}

const originalResizeObserver = globalThis.ResizeObserver;

let codeWave: PreviewWindowCodeWave;

describe("PreviewWindow", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    FakeResizeObserver.last = null;
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: FakeResizeObserver,
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    codeWave = {
      setWebPreviewBounds: vi.fn().mockResolvedValue({ ok: true }),
      setWebPreviewActive: vi.fn().mockResolvedValue({ ok: true }),
      setWebPreviewFullscreen: vi.fn().mockResolvedValue({ ok: true }),
      closeWebPreview: vi.fn().mockResolvedValue({ ok: true }),
    };
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: codeWave,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: originalResizeObserver,
    });
  });

  it("renders toolbar and host, and reports bounds plus active state on mount", async () => {
    let rect = makeRect(640, 400, 120, 64);
    const boundsSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => rect);
    try {
      await act(async () => {
        root.render(<PreviewWindow previewId="p1" />);
      });

      const host = container.querySelector(".preview-window-host");
      expect(host).not.toBeNull();
      const toolbar = container.querySelector(".preview-window-toolbar");
      expect(toolbar).not.toBeNull();
      expect(toolbar?.querySelector("span")).not.toBeNull();

      expect(codeWave.setWebPreviewBounds).toHaveBeenCalledWith({
        previewId: "p1",
        bounds: { x: 120, y: 64, width: 640, height: 400 },
      });
      expect(codeWave.setWebPreviewActive).toHaveBeenCalledWith({
        previewId: "p1",
        active: true,
        elementPickerEnabled: false,
      });

      // Resize triggers a fresh bounds report.
      rect = makeRect(800, 600, 96, 40);
      await act(async () => {
        FakeResizeObserver.last?.trigger();
      });

      expect(codeWave.setWebPreviewBounds).toHaveBeenLastCalledWith({
        previewId: "p1",
        bounds: { x: 96, y: 40, width: 800, height: 600 },
      });
    } finally {
      boundsSpy.mockRestore();
    }
  });

  it("collapses the preview via setWebPreviewFullscreen when the toolbar button is clicked", async () => {
    await act(async () => {
      root.render(<PreviewWindow previewId="p1" />);
    });

    const button = container.querySelector<HTMLButtonElement>(".preview-window-button");
    expect(button).not.toBeNull();
    // Icon-only button: the accessible name comes from title/aria-label, not text.
    expect(button?.textContent).toBe("");
    expect(button?.getAttribute("title")).toBe("chat.inspector.webExitFullscreen");
    expect(button?.getAttribute("aria-label")).toBe("chat.inspector.webExitFullscreen");

    const svg = button?.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelectorAll("path").length).toBe(4);

    await act(async () => {
      button?.click();
    });

    expect(codeWave.setWebPreviewFullscreen).toHaveBeenCalledWith({
      previewId: "p1",
      fullscreen: false,
    });
    expect(codeWave.setWebPreviewFullscreen).toHaveBeenCalledTimes(1);
  });

  it("reports active: false on unmount and never calls closeWebPreview", async () => {
    await act(async () => {
      root.render(<PreviewWindow previewId="p1" />);
    });
    codeWave.setWebPreviewActive.mockClear();
    codeWave.setWebPreviewBounds.mockClear();

    await act(async () => {
      root.unmount();
    });

    expect(codeWave.setWebPreviewActive).toHaveBeenCalledWith({
      previewId: "p1",
      active: false,
      elementPickerEnabled: false,
    });
    expect(codeWave.closeWebPreview).not.toHaveBeenCalled();
  });
});
