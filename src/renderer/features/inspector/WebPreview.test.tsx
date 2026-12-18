// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { createInitialComposerDraft } from "@renderer/features/chat/composer-state";
import { WebPreview } from "./WebPreview";
import { useInspectorStore, type InspectorWebTab } from "./inspector-store";

vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/** The window.codeWave surface WebPreview may reach (new native-view protocol). */
type WebPreviewCodeWave = {
  setWebPreviewBounds: Mock;
  setWebPreviewActive: Mock;
  captureWebPreview: Mock;
  inspectWebPreviewElement: Mock;
  dispatchWebPreviewPointer: Mock;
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

function makeTab(overrides: Partial<InspectorWebTab> = {}): InspectorWebTab {
  return {
    id: "web:p1",
    previewId: "p1",
    label: "https://example.com",
    source: { kind: "web-url", url: "https://example.com" },
    projectPath: null,
    snapshot: {
      previewId: "p1",
      url: "https://example.com",
      title: "Example",
      canGoBack: false,
      canGoForward: false,
      loading: false,
    },
    status: "ready",
    elementPickerEnabled: false,
    isFullscreen: false,
    lastPickedElement: null,
    consoleEntries: [],
    networkFailures: [],
    ...overrides,
  };
}

const PICKED_ELEMENT = {
  text: "Submit",
  selector: "button#submit",
  tagName: "button",
  url: "https://example.com",
};

const originalResizeObserver = globalThis.ResizeObserver;

let codeWave: WebPreviewCodeWave;
let clipboardWrite: Mock;

describe("WebPreview", () => {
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

    useInspectorStore.setState({
      isOpen: true,
      projectPath: null,
      activeTabId: "git-diff",
      fileTabs: [],
      webTabs: [],
      diff: { status: "idle" },
      selectedDiffFilePath: null,
      selectedHunkIndex: 0,
      navigationNotice: null,
    });
    useChatStore.setState({ composerDraft: createInitialComposerDraft() });

    clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: clipboardWrite },
    });

    codeWave = {
      setWebPreviewBounds: vi.fn().mockResolvedValue({ ok: true }),
      setWebPreviewActive: vi.fn().mockResolvedValue({ ok: true }),
      // Retired CDP screenshot APIs — the component must never reach them.
      captureWebPreview: vi.fn(),
      inspectWebPreviewElement: vi.fn(),
      dispatchWebPreviewPointer: vi.fn(),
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

  it("reports the host position and size through setWebPreviewBounds on mount and resize", async () => {
    let rect = makeRect(640, 400, 120, 64);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => rect);
    try {
      const tab = makeTab();
      await act(async () => {
        root.render(<WebPreview tab={tab} isVisible />);
      });

      expect(container.querySelector(".web-preview-host")).not.toBeNull();
      expect(codeWave.setWebPreviewBounds).toHaveBeenCalledWith({
        previewId: "p1",
        bounds: { x: 120, y: 64, width: 640, height: 400 },
      });

      rect = makeRect(800, 600, 96, 40);
      await act(async () => {
        FakeResizeObserver.last?.trigger();
      });

      expect(codeWave.setWebPreviewBounds).toHaveBeenLastCalledWith({
        previewId: "p1",
        bounds: { x: 96, y: 40, width: 800, height: 600 },
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("reports active state and visibility through setWebPreviewActive", async () => {
    const tab = makeTab();
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    expect(codeWave.setWebPreviewActive).toHaveBeenLastCalledWith({
      previewId: "p1",
      active: true,
      elementPickerEnabled: false,
    });

    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible={false} />);
    });

    expect(codeWave.setWebPreviewActive).toHaveBeenLastCalledWith({
      previewId: "p1",
      active: false,
      elementPickerEnabled: false,
    });
  });

  it("reports the picker state through setWebPreviewActive", async () => {
    const tab = makeTab();
    useInspectorStore.setState({ webTabs: [tab] });
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    const pickerButton = container.querySelector('[aria-pressed]') as HTMLButtonElement;
    expect(pickerButton).not.toBeNull();
    await act(async () => {
      pickerButton.click();
    });
    await act(async () => {
      root.render(<WebPreview tab={useInspectorStore.getState().webTabs[0]} isVisible />);
    });

    expect(codeWave.setWebPreviewActive).toHaveBeenLastCalledWith({
      previewId: "p1",
      active: true,
      elementPickerEnabled: true,
    });
  });

  it("deactivates the preview on unmount", async () => {
    const tab = makeTab();
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    await act(async () => {
      root.unmount();
    });

    expect(codeWave.setWebPreviewActive).toHaveBeenLastCalledWith({
      previewId: "p1",
      active: false,
      elementPickerEnabled: false,
    });
  });

  it("does not report bounds or active state for a pending tab", async () => {
    const tab = makeTab({
      id: "web:pending:1",
      previewId: "",
      status: "loading",
      snapshot: null,
    });
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    expect(container.querySelector(".web-preview-host")).toBeNull();
    expect(codeWave.setWebPreviewBounds).not.toHaveBeenCalled();
    expect(codeWave.setWebPreviewActive).not.toHaveBeenCalled();
    expect(FakeResizeObserver.last).toBeNull();
  });

  it("never calls pointer or inspect APIs in normal mode", async () => {
    const tab = makeTab();
    useInspectorStore.setState({ webTabs: [tab] });
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    // Normal-mode surface: clicks on the native host and the picker toggle.
    await act(async () => {
      container
        .querySelector(".web-preview-host")
        ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await act(async () => {
      (container.querySelector('[aria-pressed]') as HTMLButtonElement).click();
    });
    await act(async () => {
      root.render(<WebPreview tab={useInspectorStore.getState().webTabs[0]} isVisible />);
    });

    expect(codeWave.dispatchWebPreviewPointer).not.toHaveBeenCalled();
    expect(codeWave.inspectWebPreviewElement).not.toHaveBeenCalled();
    expect(codeWave.captureWebPreview).not.toHaveBeenCalled();
  });

  it("consumes a picked element once and acknowledges it", async () => {
    const tab = makeTab({ lastPickedElement: PICKED_ELEMENT });
    useInspectorStore.setState({ webTabs: [tab] });

    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    expect(clipboardWrite).toHaveBeenCalledTimes(1);
    expect(clipboardWrite).toHaveBeenCalledWith(PICKED_ELEMENT.text);
    // The store tab was acknowledged (cleared) by the consumption.
    expect(useInspectorStore.getState().webTabs[0].lastPickedElement).toBeNull();

    const text = useChatStore
      .getState()
      .composerDraft.segments.filter((s) => s.kind === "text")
      .map((s) => s.text)
      .join("");
    expect(text).toContain(PICKED_ELEMENT.text);
    expect(container.textContent).toContain("chat.inspector.webPicked");

    // A second pick is consumed exactly once again.
    await act(async () => {
      root.render(
        <WebPreview
          tab={makeTab({ lastPickedElement: { ...PICKED_ELEMENT, text: "Cancel" } })}
          isVisible
        />,
      );
    });

    expect(clipboardWrite).toHaveBeenCalledTimes(2);
    expect(clipboardWrite).toHaveBeenLastCalledWith("Cancel");
  });

  it("does not render the host or report bounds/active while fullscreen, and re-reports on restore", async () => {
    const rect = makeRect(640, 400, 120, 64);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => rect);
    try {
      const tab = makeTab();
      await act(async () => {
        root.render(<WebPreview tab={tab} isVisible />);
      });

      expect(container.querySelector(".web-preview-host")).not.toBeNull();
      expect(container.querySelector(".web-preview-detached")).toBeNull();
      expect(codeWave.setWebPreviewBounds).toHaveBeenCalledTimes(1);
      expect(codeWave.setWebPreviewActive).toHaveBeenLastCalledWith({
        previewId: "p1",
        active: true,
        elementPickerEnabled: false,
      });

      // Fullscreen: host unmounts, placeholder shows, bounds reporting stops,
      // and the sidebar view reports itself inactive without the picker.
      await act(async () => {
        root.render(<WebPreview tab={makeTab({ isFullscreen: true })} isVisible />);
      });

      expect(container.querySelector(".web-preview-host")).toBeNull();
      const placeholder = container.querySelector(".web-preview-detached");
      expect(placeholder).not.toBeNull();
      expect(placeholder?.textContent).toBe("chat.inspector.webExitFullscreen");
      expect(codeWave.setWebPreviewBounds).toHaveBeenCalledTimes(1);
      expect(codeWave.setWebPreviewActive).toHaveBeenLastCalledWith({
        previewId: "p1",
        active: false,
        elementPickerEnabled: false,
      });

      // Restore: host remounts and bounds are re-reported at the current rect.
      await act(async () => {
        root.render(<WebPreview tab={makeTab()} isVisible />);
      });

      expect(container.querySelector(".web-preview-host")).not.toBeNull();
      expect(container.querySelector(".web-preview-detached")).toBeNull();
      expect(codeWave.setWebPreviewBounds).toHaveBeenCalledTimes(2);
      expect(codeWave.setWebPreviewBounds).toHaveBeenLastCalledWith({
        previewId: "p1",
        bounds: { x: 120, y: 64, width: 640, height: 400 },
      });
      expect(codeWave.setWebPreviewActive).toHaveBeenLastCalledWith({
        previewId: "p1",
        active: true,
        elementPickerEnabled: false,
      });
    } finally {
      vi.restoreAllMocks();
    }
  });
  it("renders the empty-state placeholder for an empty web tab", async () => {
    const tab = makeTab({
      id: "web:pending:1",
      previewId: "",
      label: "网页",
      source: { kind: "web-url", url: "" },
      snapshot: null,
      status: "empty",
    });
    useInspectorStore.setState({
      webTabs: [tab],
      submitWebTabAddress: vi.fn(),
    });
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    // Placeholder body with globe icon and copy; no host is mounted.
    const empty = container.querySelector(".web-preview-empty");
    expect(empty).not.toBeNull();
    expect(empty?.querySelector("svg")).not.toBeNull();
    expect(empty?.textContent).toContain("chat.inspector.webEmptyPlaceholder");
    expect(container.querySelector(".web-preview-host")).toBeNull();

    // Pane header shows the browser title + meta.
    const header = container.querySelector(".web-preview-pane-header");
    expect(header?.textContent).toContain("chat.inspector.webPaneTitle");
    expect(header?.textContent).toContain("chat.inspector.webPaneMeta");

    // Address input is present and editable despite the empty status.
    const addressInput = container.querySelector(
      ".web-preview-address",
    ) as HTMLInputElement | null;
    expect(addressInput).not.toBeNull();
    expect(addressInput?.disabled).toBe(false);
    expect(addressInput?.getAttribute("placeholder")).toBe(
      "chat.inspector.webAddressSearchPlaceholder",
    );

    // Action buttons render as icon+text with their titles.
    const actionButtons = container.querySelectorAll(".web-preview-button.action");
    expect(actionButtons).toHaveLength(2);
    expect(actionButtons[0].getAttribute("title")).toBe("chat.inspector.webTogglePicker");
    expect(actionButtons[1].getAttribute("title")).toBe("chat.inspector.webDiagnostics");
  });

  it("submits a typed address through submitWebTabAddress from the empty state", async () => {
    const tab = makeTab({
      id: "web:pending:1",
      previewId: "",
      label: "网页",
      source: { kind: "web-url", url: "" },
      snapshot: null,
      status: "empty",
    });
    const submitWebTabAddress = vi.fn();
    useInspectorStore.setState({ webTabs: [tab], submitWebTabAddress });
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    const input = container.querySelector(".web-preview-address") as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setValue?.call(input, "  https://example.com  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = container.querySelector(".web-preview-toolbar") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(submitWebTabAddress).toHaveBeenCalledWith("web:pending:1", "https://example.com");
  });

  it("renders a readonly address for a local-html tab", async () => {
    const tab = makeTab({
      id: "web:l1",
      previewId: "l1",
      label: "demo.html",
      source: { kind: "local-html", projectPath: "/proj", filePath: "/proj/demo.html" },
      snapshot: {
        previewId: "l1",
        url: "file:///proj/demo.html",
        title: "demo.html",
        canGoBack: false,
        canGoForward: false,
        loading: false,
      },
      status: "ready",
    });
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    // No editable input; the file:// URL shows in the readonly globe chip.
    expect(container.querySelector(".web-preview-address")).toBeNull();
    const readonly = container.querySelector(".web-preview-address-readonly");
    expect(readonly).not.toBeNull();
    expect(readonly?.querySelector("svg")).not.toBeNull();
    expect(readonly?.querySelector("span")?.textContent).toBe("file:///proj/demo.html");

    // Pane header shows the file name + HTML meta.
    const header = container.querySelector(".web-preview-pane-header");
    expect(header?.textContent).toContain("demo.html");
    expect(header?.textContent).toContain("chat.inspector.htmlPaneMeta");
  });

  it("keeps the error branch with retry/close and an editable address", async () => {
    const tab = makeTab({
      previewId: "",
      status: "error",
      errorReason: "load-failed",
      snapshot: null,
      source: { kind: "web-url", url: "https://example.com" },
    });
    const closeWebTab = vi.fn();
    useInspectorStore.setState({ webTabs: [tab], closeWebTab });
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    expect(container.querySelector(".web-preview-error")).not.toBeNull();
    const addressInput = container.querySelector(
      ".web-preview-address",
    ) as HTMLInputElement | null;
    expect(addressInput).not.toBeNull();
    expect(addressInput?.disabled).toBe(false);

    const closeButton = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "chat.inspector.webClose",
    );
    expect(closeButton).toBeDefined();
    await act(async () => {
      closeButton?.click();
    });
    expect(closeWebTab).toHaveBeenCalledWith("web:p1");
  });

  it("renders icon-only nav buttons with their aria-labels", async () => {
    const tab = makeTab();
    await act(async () => {
      root.render(<WebPreview tab={tab} isVisible />);
    });

    const navButtons = container.querySelectorAll(".web-preview-nav button");
    expect(navButtons).toHaveLength(3);
    const labels = Array.from(navButtons).map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual([
      "chat.inspector.webBack",
      "chat.inspector.webForward",
      "chat.inspector.webReload",
    ]);
    // Icon-only: no visible text label inside the nav buttons.
    for (const b of navButtons) {
      expect(b.textContent).toBe("");
    }
  });

});
