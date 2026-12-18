// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { FilePreview, type FilePreviewTab } from "./FilePreview";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string, _code: string) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { svg: `<svg id="${id}"><text>diagram</text></svg>` };
    }),
  },
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function makeTab(overrides: Partial<FilePreviewTab> = {}): FilePreviewTab {
  return {
    id: "tab-1",
    filePath: "/src/example.ts",
    label: "example.ts",
    kind: "code",
    content: { status: "ready", value: "const x = 1;" },
    ...overrides,
  };
}

describe("FilePreview", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    useUiPreferencesStore.setState({
      locale: "en-US",
      view: "chat",
      lastProjectId: undefined,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  describe("loading state", () => {
    it("shows loading indicator when content status is loading", async () => {
      const tab = makeTab({ content: { status: "loading" } });

      await act(async () => {
        root.render(<FilePreview tab={tab} />);
      });

      expect(container.querySelector("[role='status']")).not.toBeNull();
    });
  });

  describe("error state", () => {
    it("shows error message and retry button", async () => {
      const onRetry = vi.fn();
      const tab = makeTab({
        content: { status: "error", reason: "Not found", detail: "The file could not be read." },
      });

      await act(async () => {
        root.render(<FilePreview tab={tab} onRetry={onRetry} />);
      });

      expect(container.querySelector("[role='alert']")).not.toBeNull();
      expect(container.textContent).toContain("Not found");
      expect(container.textContent).toContain("The file could not be read.");

      const retryBtn = container.querySelector("button");
      expect(retryBtn).not.toBeNull();
      await act(async () => retryBtn!.click());
      expect(onRetry).toHaveBeenCalledOnce();
    });

    it("does not render retry button when onRetry is omitted", async () => {
      const tab = makeTab({
        content: { status: "error", reason: "Error", detail: "Detail" },
      });

      await act(async () => {
        root.render(<FilePreview tab={tab} />);
      });

      expect(container.querySelector("button")).toBeNull();
    });
  });

  describe("markdown rendering", () => {
    it("renders markdown with headings, lists, tasks, tables, links, and fenced code", async () => {
      const md = [
        "# Heading",
        "",
        "- item one",
        "- item two",
        "",
        "- [x] done",
        "- [ ] pending",
        "",
        "| A | B |",
        "| - | - |",
        "| 1 | 2 |",
        "",
        "[link](https://example.com)",
        "",
        "```ts",
        "const x = 1;",
        "```",
      ].join("\n");

      const tab = makeTab({
        kind: "markdown",
        filePath: "/docs/readme.md",
        content: { status: "ready", value: md },
      });

      await act(async () => {
        root.render(<FilePreview tab={tab} />);
      });

      expect(container.querySelector("h1")).not.toBeNull();
      expect(container.querySelectorAll("li").length).toBeGreaterThanOrEqual(2);
      expect(container.querySelector("table")).not.toBeNull();
      expect(container.querySelector("input[type='checkbox']")).not.toBeNull();
      // http(s) links open in the in-app web preview, so no _blank target.
      expect(container.querySelector("a")?.getAttribute("target")).toBeNull();
      expect(container.querySelector(".code-block")).not.toBeNull();
    });
  });

  describe("code rendering", () => {
    it("renders code with line numbers", async () => {
      const code = "line 1\nline 2\nline 3";
      const tab = makeTab({
        kind: "code",
        filePath: "/src/utils.ts",
        content: { status: "ready", value: code },
      });

      await act(async () => {
        root.render(<FilePreview tab={tab} />);
      });

      const lines = container.querySelectorAll(".file-code-line");
      expect(lines).toHaveLength(3);
      expect(lines[0].querySelector(".file-code-line-number")?.textContent).toBe("1");
      expect(lines[2].querySelector(".file-code-line-number")?.textContent).toBe("3");
      expect(container.textContent).toContain("line 2");
    });

    it("renders empty lines with line numbers", async () => {
      const code = "line 1\n\nline 3";
      const tab = makeTab({
        kind: "code",
        filePath: "/src/utils.ts",
        content: { status: "ready", value: code },
      });

      await act(async () => {
        root.render(<FilePreview tab={tab} />);
      });

      const lines = container.querySelectorAll(".file-code-line");
      expect(lines).toHaveLength(3);
      expect(lines[0].querySelector(".file-code-line-number")?.textContent).toBe("1");
      expect(lines[1].querySelector(".file-code-line-number")?.textContent).toBe("2");
      expect(lines[2].querySelector(".file-code-line-number")?.textContent).toBe("3");
    });

    it("includes Highlight.js markup for known languages", async () => {
      const code = "const answer = 42;";
      const tab = makeTab({
        kind: "code",
        filePath: "/src/app.ts",
        content: { status: "ready", value: code },
      });

      await act(async () => {
        root.render(<FilePreview tab={tab} />);
      });

      const content = container.querySelector(".file-code-line-content");
      // Highlight.js wraps keywords in <span class="hljs-keyword">
      expect(content?.innerHTML).toContain("hljs-keyword");
    });

    it("falls back to plaintext for unknown file extensions", async () => {
      const code = "some text content";
      const tab = makeTab({
        kind: "code",
        filePath: "/data/notes.txt",
        content: { status: "ready", value: code },
      });

      await act(async () => {
        root.render(<FilePreview tab={tab} />);
      });

      // File still renders with line numbers
      expect(container.querySelector(".file-code-line")).not.toBeNull();
      expect(container.textContent).toContain("some text content");
    });
  });
});
