// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { CodeBlock } from "./CodeBlock";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("CodeBlock", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    Object.assign(navigator, {
      clipboard: { writeText },
    });

    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    writeText.mockReset();
  });

  it("folds long code blocks after 24 visible lines and expands them on demand", async () => {
    const code = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n");

    await act(async () => {
      root.render(
        <CodeBlock
          code={code}
          language="ts"
        />,
      );
    });

    expect(container.textContent).toContain("line 24");
    expect(container.textContent).not.toContain("line 30");

    const expand = container.querySelector("button[data-action='expand-code']") as HTMLButtonElement;
    await act(async () => expand.click());

    expect(container.textContent).toContain("line 30");
  });

  it("copies the raw code text instead of the highlighted markup", async () => {
    await act(async () => {
      root.render(
        <CodeBlock
          code={"const answer = 42;\nconsole.log(answer);"}
          language="ts"
        />,
      );
    });

    const copy = container.querySelector("button[data-action='copy-code']") as HTMLButtonElement;
    await act(async () => copy.click());

    expect(writeText).toHaveBeenCalledWith("const answer = 42;\nconsole.log(answer);");
  });

  it("renders all lines when fold is false without an expand button", async () => {
    const code = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n");

    await act(async () => {
      root.render(
        <CodeBlock
          code={code}
          language="ts"
          fold={false}
        />,
      );
    });

    expect(container.textContent).toContain("line 30");
    expect(container.querySelector("button[data-action='expand-code']")).toBeNull();
  });
});
