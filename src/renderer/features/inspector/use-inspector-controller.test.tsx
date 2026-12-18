// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInspectorController } from "./use-inspector-controller";

const mockResetForProject = vi.fn();
const mockLoadProjectDiff = vi.fn();
const mockActivateTab = vi.fn();

const mockStoreState = {
  isOpen: true,
  diff: { status: "idle" } as any,
  fileTabs: [] as any[],
  activeTabId: "git-diff" as string,
};

function mockUseInspectorStore(
  selector: (s: typeof mockStoreState) => unknown,
) {
  return selector(mockStoreState);
}
mockUseInspectorStore.getState = () => ({
  ...mockStoreState,
  resetForProject: mockResetForProject,
  loadProjectDiff: mockLoadProjectDiff,
  activateTab: mockActivateTab,
});

vi.mock("./inspector-store", () => ({
  useInspectorStore: mockUseInspectorStore,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function Harness({ projectPath }: { projectPath: string | null }) {
  useInspectorController(projectPath);
  return null;
}

describe("useInspectorController", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    mockStoreState.isOpen = true;
    mockStoreState.diff = { status: "idle" };
    mockStoreState.fileTabs = [];
    mockStoreState.activeTabId = "git-diff";
    mockActivateTab.mockReset();
    mockResetForProject.mockReset();
    mockLoadProjectDiff.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("calls resetForProject and loadProjectDiff when projectPath changes", async () => {
    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });

    expect(mockResetForProject).toHaveBeenCalledWith("/test");
    expect(mockLoadProjectDiff).toHaveBeenCalledWith("/test");
  });

  it("calls resetForProject with null when projectPath becomes null", async () => {
    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });
    mockResetForProject.mockReset();
    mockLoadProjectDiff.mockReset();

    await act(async () => {
      root.render(<Harness projectPath={null} />);
    });

    expect(mockResetForProject).toHaveBeenCalledWith(null);
    expect(mockLoadProjectDiff).not.toHaveBeenCalled();
  });

  it("does not call resetForProject when projectPath stays the same", async () => {
    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });
    mockResetForProject.mockReset();
    mockLoadProjectDiff.mockReset();

    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });

    expect(mockResetForProject).not.toHaveBeenCalled();
    expect(mockLoadProjectDiff).not.toHaveBeenCalled();
  });

  it("loads diff when inspector opens and diff is idle", async () => {
    mockStoreState.isOpen = false;
    mockStoreState.diff = { status: "idle" };

    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });
    mockResetForProject.mockReset();
    mockLoadProjectDiff.mockReset();

    mockStoreState.isOpen = true;

    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });

    expect(mockLoadProjectDiff).toHaveBeenCalledWith("/test");
  });

  it("does not load diff when inspector opens but diff is already loading", async () => {
    mockStoreState.isOpen = false;
    mockStoreState.diff = {
      status: "loading",
      requestId: 1,
      projectPath: "/test",
    };

    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });
    mockLoadProjectDiff.mockReset();

    mockStoreState.isOpen = true;

    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });

    expect(mockLoadProjectDiff).not.toHaveBeenCalled();
  });

  it("reloads diff when inspector opens even if diff is already ready", async () => {
    mockStoreState.isOpen = false;
    mockStoreState.diff = {
      status: "ready",
      projectPath: "/test",
      value: { branch: null, files: [], additions: 0, deletions: 0 },
    };

    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });
    mockLoadProjectDiff.mockReset();

    mockStoreState.isOpen = true;

    await act(async () => {
      root.render(<Harness projectPath="/test" />);
    });

    expect(mockLoadProjectDiff).toHaveBeenCalledWith("/test");
  });

  it("does not load diff when inspector opens but projectPath is null", async () => {
    mockStoreState.isOpen = false;

    await act(async () => {
      root.render(<Harness projectPath={null} />);
    });
    mockLoadProjectDiff.mockReset();

    mockStoreState.isOpen = true;

    await act(async () => {
      root.render(<Harness projectPath={null} />);
    });

    expect(mockLoadProjectDiff).not.toHaveBeenCalled();
  });

  it("calls activateTab with the active tab id when the inspector opens", async () => {
    mockStoreState.isOpen = false;
    mockStoreState.activeTabId = "git-diff";

    await act(async () => {
      root.render(<Harness projectPath="/repo" />);
    });
    mockActivateTab.mockReset();

    mockStoreState.isOpen = true;

    await act(async () => {
      root.render(<Harness projectPath="/repo" />);
    });

    expect(mockActivateTab).toHaveBeenCalledWith("git-diff");
  });

  it("does not call activateTab when the active file tab is loading", async () => {
    mockStoreState.isOpen = false;
    mockStoreState.activeTabId = "file:src/a.ts";
    mockStoreState.fileTabs = [
      { id: "file:src/a.ts", content: { status: "loading", requestId: 1 } },
    ];

    await act(async () => {
      root.render(<Harness projectPath="/repo" />);
    });
    mockActivateTab.mockReset();

    mockStoreState.isOpen = true;

    await act(async () => {
      root.render(<Harness projectPath="/repo" />);
    });

    expect(mockActivateTab).not.toHaveBeenCalled();
  });
});
