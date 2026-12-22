// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitDiffView } from "./GitDiffView";

// Mock the store
const mockStore = {
  diff: { status: "idle" } as any,
  selectedDiffFilePath: null as string | null,
  selectedHunkIndex: 0,
  navigationNotice: null as string | null,
  retryProjectDiff: vi.fn(),
};

vi.mock("./inspector-store", () => ({
  useInspectorStore: (selector: (s: typeof mockStore) => unknown) =>
    selector(mockStore),
}));

// Mock useT
vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) => {
    if (vars) {
      return key.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ""));
    }
    return key;
  },
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("GitDiffView", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    mockStore.diff = { status: "idle" };
    mockStore.selectedDiffFilePath = null;
    mockStore.selectedHunkIndex = 0;
    mockStore.navigationNotice = null;
    mockStore.retryProjectDiff = vi.fn();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  describe("loading state", () => {
    it("renders a status region with loading text", async () => {
      mockStore.diff = {
        status: "loading",
        requestId: 1,
        projectPath: "/test",
      };

      await act(async () => {
        root.render(<GitDiffView />);
      });

      const status = container.querySelector('[role="status"]');
      expect(status).not.toBeNull();
      expect(status!.textContent).toBe("chat.inspector.loading");
    });
  });

  describe("error state", () => {
    it("renders error detail and a retry button", async () => {
      mockStore.diff = {
        status: "error",
        projectPath: "/test",
        reason: "git-execution-failed",
        detail: "fatal: not a git repository",
      };

      await act(async () => {
        root.render(<GitDiffView />);
      });

      expect(container.textContent).toContain("chat.inspector.gitDiffUnavailable");
      expect(container.textContent).not.toContain("fatal: not a git repository");
      const retryBtn = container.querySelector("button");
      expect(retryBtn).not.toBeNull();
      expect(retryBtn!.textContent).toBe("chat.inspector.retry");

      await act(async () => retryBtn!.click());
      expect(mockStore.retryProjectDiff).toHaveBeenCalledOnce();
    });
  });

  describe("not-a-repository state", () => {
    it("shows the initialization message without exposing Git output", async () => {
      mockStore.diff = {
        status: "error",
        projectPath: "/test",
        reason: "not-a-git-repository",
        detail: "fatal: NOT A GIT REPOSITORY",
      };

      await act(async () => {
        root.render(<GitDiffView />);
      });

      expect(container.textContent).toContain("chat.inspector.gitNotInitialized");
      expect(container.textContent).not.toContain("fatal");
      expect(container.querySelector("button")).toBeNull();
    });
  });

  describe("idle state", () => {
    it("renders an empty pane", async () => {
      mockStore.diff = { status: "idle" };

      await act(async () => {
        root.render(<GitDiffView />);
      });

      const pane = container.querySelector(".inspector-pane");
      expect(pane).not.toBeNull();
      expect(pane!.childElementCount).toBe(0);
    });
  });

  describe("empty diff", () => {
    it("shows no-changes message when diff has zero files", async () => {
      mockStore.diff = {
        status: "ready",
        projectPath: "/test",
        value: {
          branch: "main",
          files: [],
          additions: 0,
          deletions: 0,
        },
      };

      await act(async () => {
        root.render(<GitDiffView />);
      });

      const emptyState = container.querySelector(".git-diff-empty-state");
      expect(emptyState).not.toBeNull();
      expect(emptyState!.textContent).toContain("chat.inspector.noChanges");
      expect(emptyState!.querySelector("svg")).not.toBeNull();
      expect(emptyState!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    });
  });

  describe("populated diff", () => {
    it("renders file cards with hunk headers and line rows", async () => {
      mockStore.diff = {
        status: "ready",
        projectPath: "/test",
        value: {
          branch: "main",
          files: [
            {
              oldPath: "src/foo.ts",
              newPath: "src/foo.ts",
              status: "modified" as const,
              additions: 2,
              deletions: 1,
              hunks: [
                {
                  header: "@@ -1,3 +1,4 @@",
                  oldStart: 1,
                  newStart: 1,
                  lines: [
                    {
                      kind: "context",
                      content: "import { x } from 'y';",
                      oldLine: 1,
                      newLine: 1,
                    },
                    {
                      kind: "deletion",
                      content: "const old = 1;",
                      oldLine: 2,
                      newLine: null,
                    },
                    {
                      kind: "addition",
                      content: "const updated = 2;",
                      oldLine: null,
                      newLine: 2,
                    },
                    {
                      kind: "addition",
                      content: "const extra = 3;",
                      oldLine: null,
                      newLine: 3,
                    },
                  ],
                },
              ],
            },
          ],
          additions: 2,
          deletions: 1,
        },
      };

      await act(async () => {
        root.render(<GitDiffView />);
      });

      // Diff header
      expect(container.textContent).toContain("chat.inspector.gitDiff");
      expect(container.textContent).toContain("chat.inspector.vsHead");

      // File card
      expect(container.textContent).toContain("src/foo.ts");
      expect(container.textContent).toContain("+2");
      expect(container.textContent).toContain("-1");

      // Hunk header
      expect(container.textContent).toContain("@@ -1,3 +1,4 @@");

      // Line content
      expect(container.textContent).toContain("import { x } from 'y';");
      expect(container.textContent).toContain("const old = 1;");
      expect(container.textContent).toContain("const updated = 2;");
      expect(container.textContent).toContain("const extra = 3;");

      // Line kind classes
      const contextLine = container.querySelector(".diff-line-context");
      const deletionLine = container.querySelector(".diff-line-deletion");
      const additionLines = container.querySelectorAll(".diff-line-addition");

      expect(contextLine).not.toBeNull();
      expect(deletionLine).not.toBeNull();
      expect(additionLines.length).toBe(2);

      // Line number rendering
      expect(contextLine!.querySelector(".diff-line-old")!.textContent).toBe(
        "1",
      );
      expect(contextLine!.querySelector(".diff-line-new")!.textContent).toBe(
        "1",
      );

      // Deletion has oldLine but null newLine
      expect(
        deletionLine!.querySelector(".diff-line-old")!.textContent,
      ).toBe("2");
      expect(
        deletionLine!.querySelector(".diff-line-new")!.textContent,
      ).toBe("");

      // Addition sign prefix
      const additionContent =
        additionLines[0].querySelector(".diff-line-content")!;
      expect(additionContent.textContent).toMatch(/^\+/);
    });

    it("highlights selected file with data-selected attribute", async () => {
      mockStore.diff = {
        status: "ready",
        projectPath: "/test",
        value: {
          branch: null,
          files: [
            {
              oldPath: "a.ts",
              newPath: "a.ts",
              status: "modified" as const,
              additions: 1,
              deletions: 0,
              hunks: [
                {
                  header: "@@ -1 +1 @@",
                  oldStart: 1,
                  newStart: 1,
                  lines: [
                    {
                      kind: "addition",
                      content: "new line",
                      oldLine: null,
                      newLine: 1,
                    },
                  ],
                },
              ],
            },
            {
              oldPath: "b.ts",
              newPath: "b.ts",
              status: "modified" as const,
              additions: 1,
              deletions: 0,
              hunks: [
                {
                  header: "@@ -1 +1 @@",
                  oldStart: 1,
                  newStart: 1,
                  lines: [
                    {
                      kind: "addition",
                      content: "another",
                      oldLine: null,
                      newLine: 1,
                    },
                  ],
                },
              ],
            },
          ],
          additions: 2,
          deletions: 0,
        },
      };
      mockStore.selectedDiffFilePath = "a.ts";
      mockStore.selectedHunkIndex = 0;

      await act(async () => {
        root.render(<GitDiffView />);
      });

      const cards = container.querySelectorAll(".diff-file-card");
      expect(cards.length).toBe(2);
      expect(cards[0].getAttribute("data-selected")).toBe("true");
      expect(cards[1].hasAttribute("data-selected")).toBe(false);

      // The selected hunk should have data-focused
      const focused = container.querySelector("[data-focused]");
      expect(focused).not.toBeNull();
    });

    it("shows navigation notice when present", async () => {
      mockStore.diff = {
        status: "ready",
        projectPath: "/test",
        value: {
          branch: null,
          files: [
            {
              oldPath: "x.ts",
              newPath: "x.ts",
              status: "modified" as const,
              additions: 0,
              deletions: 0,
              hunks: [],
            },
          ],
          additions: 0,
          deletions: 0,
        },
      };
      mockStore.navigationNotice = "File not found in diff";

      await act(async () => {
        root.render(<GitDiffView />);
      });

      const notice = container.querySelector(".inspector-notice");
      expect(notice).not.toBeNull();
      expect(notice!.textContent).toBe("File not found in diff");
    });

    it("shows uncommitted label when branch is null", async () => {
      mockStore.diff = {
        status: "ready",
        projectPath: "/test",
        value: {
          branch: null,
          files: [
            {
              oldPath: "f.ts",
              newPath: "f.ts",
              status: "modified" as const,
              additions: 0,
              deletions: 0,
              hunks: [],
            },
          ],
          additions: 0,
          deletions: 0,
        },
      };

      await act(async () => {
        root.render(<GitDiffView />);
      });

      expect(container.textContent).toContain("chat.inspector.uncommitted");
    });
  });
});
