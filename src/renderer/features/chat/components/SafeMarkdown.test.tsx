// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openInspector = vi.fn();
const openFilePreview = vi.fn();
const openGitDiff = vi.fn();
const openWebPreview = vi.fn();
const openLocalHtmlPreview = vi.fn();
const chatState = {
  projectPath: "/workspace/project" as string | null,
  timeline: [],
};
const inspectorState = {
  openInspector,
  openFilePreview,
  openGitDiff,
  openWebPreview,
  openLocalHtmlPreview,
};

vi.mock("@renderer/features/chat/chat-store", () => ({
  useChatStore: Object.assign(
    <T,>(selector?: (state: typeof chatState) => T) => selector ? selector(chatState) : chatState,
    { getState: () => chatState },
  ),
}));

vi.mock("@renderer/features/inspector/inspector-store", () => ({
  useInspectorStore: Object.assign(
    <T,>(selector?: (state: typeof inspectorState) => T) => selector ? selector(inspectorState) : inspectorState,
    { getState: () => inspectorState },
  ),
}));

import { SafeMarkdown } from "./SafeMarkdown";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function clickLink(link: HTMLAnchorElement): boolean {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  act(() => {
    link.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

describe("SafeMarkdown project file links", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    chatState.projectPath = "/workspace/project";
    chatState.timeline = [];
    openInspector.mockReset();
    openFilePreview.mockReset();
    openGitDiff.mockReset();
    openWebPreview.mockReset();
    openLocalHtmlPreview.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("opens a summarized project file in the right inspector instead of a modal", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[src/foo.ts](src/foo.ts)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(clickLink(link)).toBe(true);
    expect(openInspector).toHaveBeenCalledTimes(1);
    expect(openFilePreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath: "src/foo.ts",
    });
    expect(openGitDiff).not.toHaveBeenCalled();
    expect(document.querySelector(".modal-stage")).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("preserves and opens a long relative project path", () => {
    const filePath = "src/renderer/features/chat/components/very/deeply/nested/summary-file-reference.tsx";
    act(() => {
      root.render(<SafeMarkdown markdown={`[${filePath}](${filePath})`} />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(link.textContent).toBe(filePath);
    expect(link.getAttribute("href")).toBe(filePath);
    expect(clickLink(link)).toBe(true);
    expect(openFilePreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath,
    });
  });

  it("opens HTTP links in the web preview instead of a new window", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[example](https://example.com)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("rel")).toBeNull();
    expect(clickLink(link)).toBe(true);
    expect(openInspector).toHaveBeenCalledTimes(1);
    expect(openWebPreview).toHaveBeenCalledWith("https://example.com");
    expect(openFilePreview).not.toHaveBeenCalled();
  });

  it("opens an .html project file link in the web preview", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[页面](index.html)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(link.getAttribute("target")).toBeNull();
    expect(clickLink(link)).toBe(true);
    expect(openInspector).toHaveBeenCalledTimes(1);
    expect(openLocalHtmlPreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath: "index.html",
    });
    expect(openFilePreview).not.toHaveBeenCalled();
    expect(openGitDiff).not.toHaveBeenCalled();
  });

  it("opens an .htm project file link in the web preview", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[old](docs/legacy.htm)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(clickLink(link)).toBe(true);
    expect(openLocalHtmlPreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath: "docs/legacy.htm",
    });
    expect(openFilePreview).not.toHaveBeenCalled();
  });

  it("prevents default for project links when no project is active instead of opening a blank window", () => {
    chatState.projectPath = null;
    act(() => {
      root.render(<SafeMarkdown markdown="[src/foo.ts](src/foo.ts)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(clickLink(link)).toBe(true);
    expect(openInspector).not.toHaveBeenCalled();
    expect(openFilePreview).not.toHaveBeenCalled();
  });

  it("prevents default for paths outside the active project instead of opening a blank window", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[outside](/private/outside.ts)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(clickLink(link)).toBe(true);
    expect(openInspector).not.toHaveBeenCalled();
    expect(openFilePreview).not.toHaveBeenCalled();
  });

  it("strips a trailing :lineNumber suffix before opening the file preview", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[src/foo.ts:40](src/foo.ts:40)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(clickLink(link)).toBe(true);
    expect(openFilePreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath: "src/foo.ts",
    });
  });

  it("strips a #L line anchor before opening the file preview", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[src/foo.ts#L40](src/foo.ts#L40)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(clickLink(link)).toBe(true);
    expect(openFilePreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath: "src/foo.ts",
    });
  });

  it("strips a query string before opening the file preview", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[src/foo.ts?foo=1](src/foo.ts?foo=1)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(clickLink(link)).toBe(true);
    expect(openFilePreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath: "src/foo.ts",
    });
  });

  it("does not use target=_blank for project file links", () => {
    act(() => {
      root.render(<SafeMarkdown markdown="[src/foo.ts](src/foo.ts)" />);
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("rel")).toBeNull();
  });

  it("opens local:// plan artifacts in the project .plans/local directory", () => {
    act(() => {
      root.render(
        <SafeMarkdown markdown="[plan](local://encode-project-path-plan.md)" />,
      );
    });

    const link = container.querySelector("a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("local://encode-project-path-plan.md");
    expect(link.getAttribute("target")).toBeNull();
    expect(clickLink(link)).toBe(true);
    expect(openFilePreview).toHaveBeenCalledWith({
      projectPath: "/workspace/project",
      filePath: ".plans/local/encode-project-path-plan.md",
    });
  });
});
