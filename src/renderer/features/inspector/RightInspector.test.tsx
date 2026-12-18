// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RightInspector } from "./RightInspector";

// Mock store state
const mockStoreState = {
  isOpen: true,
  activeTabId: "git-diff" as string,
  fileTabs: [] as Array<{
    id: string;
    projectPath: string;
    filePath: string;
    label: string;
    kind: "markdown" | "code";
  }>,
  webTabs: [] as Array<{
    id: string;
    label: string;
    previewId: string;
    status: "loading" | "ready" | "error";
    isFullscreen: boolean;
  }>,
  closeFileTab: vi.fn(),
  openGitDiff: vi.fn(),
  openFilePreview: vi.fn(),
  closeWebTab: vi.fn(),
  setWebTabFullscreen: vi.fn(),
  activateTab: vi.fn(),
};

const mockGetState = vi.fn(() => mockStoreState);
const mockSetState = vi.fn();

function mockUseInspectorStore(
  selector: (s: typeof mockStoreState) => unknown,
) {
  return selector(mockStoreState);
}
mockUseInspectorStore.getState = mockGetState;
mockUseInspectorStore.setState = mockSetState;

vi.mock("./inspector-store", () => ({
  useInspectorStore: mockUseInspectorStore,
}));

// Mock child components
vi.mock("./GitDiffView", () => ({
  GitDiffView: () => "GitDiffView",
}));

vi.mock("./FilePreview", () => ({
  FilePreview: () => "FilePreview",
}));

vi.mock("./WebPreview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./WebPreview")>();
  return {
    ...actual,
    WebPreview: () => "WebPreview",
  };
});

// Mock useT
vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("RightInspector", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    mockStoreState.isOpen = true;
    mockStoreState.activeTabId = "git-diff";
    mockStoreState.fileTabs = [];
    mockStoreState.webTabs = [];
    mockStoreState.closeFileTab = vi.fn();
    mockStoreState.openGitDiff = vi.fn();
    mockStoreState.openFilePreview = vi.fn();
    mockStoreState.closeWebTab = vi.fn();
    mockStoreState.setWebTabFullscreen = vi.fn();
    mockStoreState.activateTab = vi.fn();
    mockGetState.mockReturnValue(mockStoreState);
    mockSetState.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  describe("visibility", () => {
    it("renders visible aside when isOpen is true", async () => {
      mockStoreState.isOpen = true;

      await act(async () => {
        root.render(<RightInspector />);
      });

      const aside = container.querySelector("aside");
      expect(aside).not.toBeNull();
      expect(aside!.className).toBe("inspector");
      expect(aside!.getAttribute("aria-hidden")).toBe("false");
    });

    it("renders hidden aside when isOpen is false", async () => {
      mockStoreState.isOpen = false;

      await act(async () => {
        root.render(<RightInspector />);
      });

      const aside = container.querySelector("aside");
      expect(aside).not.toBeNull();
      expect(aside!.className).toContain("hidden");
      expect(aside!.getAttribute("aria-hidden")).toBe("true");
    });
  });

  describe("tab bar", () => {
    it("renders git-diff tab as first and only tab when no file tabs", async () => {
      mockStoreState.fileTabs = [];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll('[role="tab"]');
      expect(tabs.length).toBe(1);
      expect(tabs[0].textContent).toBe("chat.inspector.gitDiffTab");
      expect(tabs[0].getAttribute("aria-selected")).toBe("true");
      expect(tabs[0].getAttribute("aria-controls")).toBe(
        "inspector-panel-git-diff",
      );
    });

    it("renders file tabs alongside git-diff tab", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:src/foo.ts",
          projectPath: "/test",
          filePath: "src/foo.ts",
          label: "foo.ts",
          kind: "code",
        },
        {
          id: "file:README.md",
          projectPath: "/test",
          filePath: "README.md",
          label: "README.md",
          kind: "markdown",
        },
      ];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll('[role="tab"]');
      expect(tabs.length).toBe(3); // git-diff + 2 files
      expect(tabs[1].textContent).toBe("foo.ts");
      expect(tabs[2].textContent).toBe("README.md");
    });

    it("has close buttons on file tabs", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:src/foo.ts",
          projectPath: "/test",
          filePath: "src/foo.ts",
          label: "foo.ts",
          kind: "code",
        },
      ];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const closeBtn = container.querySelector(".inspector-tab-close");
      expect(closeBtn).not.toBeNull();
      expect(closeBtn!.getAttribute("aria-label")).toBe("Close foo.ts");

      await act(async () => (closeBtn as HTMLButtonElement).click());
      expect(mockStoreState.closeFileTab).toHaveBeenCalledWith(
        "file:src/foo.ts",
      );
    });

    it("renders web tabs alongside git-diff and closes them via closeWebTab", async () => {
      mockStoreState.webTabs = [
        {
          id: "web:p1",
          label: "example.com",
          previewId: "p1",
          status: "ready",
          isFullscreen: false,
        },
      ];
      mockStoreState.activeTabId = "web:p1";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll('[role="tab"]');
      expect(tabs.length).toBe(2); // git-diff + web
      expect(tabs[1].textContent).toBe("example.com");
      expect(tabs[1].getAttribute("aria-selected")).toBe("true");

      const closeBtn = container.querySelector(".inspector-tab-close");
      expect(closeBtn).not.toBeNull();
      await act(async () => (closeBtn as HTMLButtonElement).click());
      expect(mockStoreState.closeWebTab).toHaveBeenCalledWith("web:p1");
    });

    it("has no close button on git-diff tab", async () => {
      mockStoreState.fileTabs = [];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const closeButtons = container.querySelectorAll(".inspector-tab-close");
      expect(closeButtons.length).toBe(0);
    });

    it("calls activateTab with the file tab id when a file tab is clicked", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:src/foo.ts",
          projectPath: "/test",
          filePath: "src/foo.ts",
          label: "foo.ts",
          kind: "code",
        },
      ];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll('[role="tab"]');
      await act(async () => {
        (tabs[1] as HTMLButtonElement).click();
      });

      expect(mockStoreState.activateTab).toHaveBeenCalledWith("file:src/foo.ts");
    });

    it("calls activateTab with the web tab id when a web tab is clicked", async () => {
      mockStoreState.webTabs = [
        {
          id: "web:p1",
          label: "example.com",
          previewId: "p1",
          status: "ready",
          isFullscreen: false,
        },
      ];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll('[role="tab"]');
      await act(async () => {
        (tabs[1] as HTMLButtonElement).click();
      });

      expect(mockStoreState.activateTab).toHaveBeenCalledWith("web:p1");
    });

    it("sets roving tabIndex on tabs", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:a.ts",
          projectPath: "/test",
          filePath: "a.ts",
          label: "a.ts",
          kind: "code",
        },
      ];
      mockStoreState.activeTabId = "git-diff";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll('[role="tab"]');
      expect(tabs[0].getAttribute("tabIndex")).toBe("0");
      expect(tabs[1].getAttribute("tabIndex")).toBe("-1");
    });
  });

  describe("fullscreen button", () => {
    it("renders an icon-only expand button when the active tab is a non-fullscreen web tab", async () => {
      mockStoreState.webTabs = [
        {
          id: "web:p1",
          label: "example.com",
          previewId: "p1",
          status: "ready",
          isFullscreen: false,
        },
      ];
      mockStoreState.activeTabId = "web:p1";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const button = container.querySelector(
        ".inspector-fullscreen-button",
      ) as HTMLButtonElement;
      expect(button).not.toBeNull();
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(button.getAttribute("aria-label")).toBe(
        "chat.inspector.webFullscreen",
      );
      expect(button.title).toBe("chat.inspector.webFullscreen");
      expect(button.disabled).toBe(false);
      // Icon-only: no text label, renders the expand icon.
      expect(button.textContent).toBe("");
      expect(button.querySelector("svg")).not.toBeNull();
      expect(
        button
          .querySelector("svg path")
          ?.getAttribute("d"),
      ).toBe("M8 3H5a2 2 0 0 0-2 2v3");
      // Not part of the roving-tablist keyboard navigation set.
      expect(button.getAttribute("role")).toBeNull();
    });

    it("renders the collapse icon and pressed state when the active web tab is fullscreen", async () => {
      mockStoreState.webTabs = [
        {
          id: "web:p1",
          label: "example.com",
          previewId: "p1",
          status: "ready",
          isFullscreen: true,
        },
      ];
      mockStoreState.activeTabId = "web:p1";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const button = container.querySelector(
        ".inspector-fullscreen-button",
      ) as HTMLButtonElement;
      expect(button).not.toBeNull();
      expect(button.className).toContain("active");
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(button.getAttribute("aria-label")).toBe(
        "chat.inspector.webExitFullscreen",
      );
      expect(
        button
          .querySelector("svg path")
          ?.getAttribute("d"),
      ).toBe("M8 3v3a2 2 0 0 1-2 2H3");
    });

    it("disables the button when the web tab is not ready", async () => {
      mockStoreState.webTabs = [
        {
          id: "web:p1",
          label: "example.com",
          previewId: "p1",
          status: "loading",
          isFullscreen: false,
        },
      ];
      mockStoreState.activeTabId = "web:p1";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const button = container.querySelector(
        ".inspector-fullscreen-button",
      ) as HTMLButtonElement;
      expect(button).not.toBeNull();
      expect(button.disabled).toBe(true);
    });

    it("toggles fullscreen through setWebTabFullscreen when clicked", async () => {
      mockStoreState.webTabs = [
        {
          id: "web:p1",
          label: "example.com",
          previewId: "p1",
          status: "ready",
          isFullscreen: false,
        },
      ];
      mockStoreState.activeTabId = "web:p1";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const button = container.querySelector(
        ".inspector-fullscreen-button",
      ) as HTMLButtonElement;
      await act(async () => button.click());
      expect(mockStoreState.setWebTabFullscreen).toHaveBeenCalledWith(
        "web:p1",
        true,
      );
    });

    it("does not render the button when the active tab is git-diff or a file tab", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:src/foo.ts",
          projectPath: "/test",
          filePath: "src/foo.ts",
          label: "foo.ts",
          kind: "code",
        },
      ];
      mockStoreState.activeTabId = "file:src/foo.ts";

      await act(async () => {
        root.render(<RightInspector />);
      });
      expect(container.querySelector(".inspector-fullscreen-button")).toBeNull();

      mockStoreState.activeTabId = "git-diff";
      mockStoreState.fileTabs = [];
      await act(async () => {
        root.render(<RightInspector />);
      });
      expect(container.querySelector(".inspector-fullscreen-button")).toBeNull();
    });
  });

  describe("keyboard navigation", () => {
    it("moves focus right on ArrowRight", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:a.ts",
          projectPath: "/test",
          filePath: "a.ts",
          label: "a.ts",
          kind: "code",
        },
        {
          id: "file:b.ts",
          projectPath: "/test",
          filePath: "b.ts",
          label: "b.ts",
          kind: "code",
        },
      ];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll<HTMLElement>('[role="tab"]');
      tabs[0].focus();

      const tablist = container.querySelector('[role="tablist"]')!;
      await act(async () => {
        tablist.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
      });

      expect(document.activeElement).toBe(tabs[1]);
    });

    it("wraps focus from last to first on ArrowRight", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:a.ts",
          projectPath: "/test",
          filePath: "a.ts",
          label: "a.ts",
          kind: "code",
        },
      ];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll<HTMLElement>('[role="tab"]');
      tabs[tabs.length - 1].focus();

      const tablist = container.querySelector('[role="tablist"]')!;
      await act(async () => {
        tablist.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
      });

      expect(document.activeElement).toBe(tabs[0]);
    });

    it("moves focus left on ArrowLeft", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:a.ts",
          projectPath: "/test",
          filePath: "a.ts",
          label: "a.ts",
          kind: "code",
        },
      ];

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabs = container.querySelectorAll<HTMLElement>('[role="tab"]');
      tabs[1].focus();

      const tablist = container.querySelector('[role="tablist"]')!;
      await act(async () => {
        tablist.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
      });

      expect(document.activeElement).toBe(tabs[0]);
    });
  });

  describe("tab panels", () => {
    it("shows GitDiffView panel when git-diff tab is active", async () => {
      mockStoreState.activeTabId = "git-diff";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const panel = container.querySelector("#inspector-panel-git-diff");
      expect(panel).not.toBeNull();
      expect(panel!.getAttribute("role")).toBe("tabpanel");
      expect(panel!.textContent).toBe("GitDiffView");
    });

    it("shows FilePreview panel when a file tab is active", async () => {
      mockStoreState.fileTabs = [
        {
          id: "file:src/foo.ts",
          projectPath: "/test",
          filePath: "src/foo.ts",
          label: "foo.ts",
          kind: "code",
        },
      ];
      mockStoreState.activeTabId = "file:src/foo.ts";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabpanels = container.querySelectorAll('[role="tabpanel"]');
      expect(tabpanels.length).toBe(1);
      expect(tabpanels[0].textContent).toContain("FilePreview");
    });

    it("shows WebPreview panel when a web tab is active", async () => {
      mockStoreState.webTabs = [
        {
          id: "web:p1",
          label: "example.com",
          previewId: "p1",
          status: "ready",
          isFullscreen: false,
        },
      ];
      mockStoreState.activeTabId = "web:p1";

      await act(async () => {
        root.render(<RightInspector />);
      });

      const tabpanels = container.querySelectorAll('[role="tabpanel"]');
      expect(tabpanels.length).toBe(1);
      expect(tabpanels[0].textContent).toContain("WebPreview");
    });
  });
});
