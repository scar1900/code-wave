// @vitest-environment jsdom

import { act, type ReactElement } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageRenderBoundary } from "./MessageRenderBoundary";
import { MessageContent } from "./MessageContent";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string, code: string) => {
      if (!code || code === "INVALID SYNTAX") {
        throw new Error("Syntax error");
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { svg: `<svg id="${id}"><text>diagram</text></svg>` };
    }),
  },
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function wait(ms = 50): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("assistant message rendering", () => {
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
  });

  it("renders assistant text as markdown instead of a raw blob", async () => {
    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText={"# Heading\n\n- alpha\n- beta"}>
          <MessageContent
            role="assistant"
            text={"# Heading\n\n- alpha\n- beta"}
            isStreaming={false}
          />
        </MessageRenderBoundary>,
      );
    });

    expect(container.querySelector("h1")?.textContent).toBe("Heading");
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("shows an unmatched streaming fence as a provisional code block", async () => {
    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText={"Before code\n```ts\nconst answer = 42;"}>
          <MessageContent
            role="assistant"
            text={"Before code\n```ts\nconst answer = 42;"}
            isStreaming={true}
          />
        </MessageRenderBoundary>,
      );
    });

    expect(container.textContent).toContain("Before code");
    expect(container.querySelector(".code-block")?.getAttribute("data-provisional")).toBe("true");
  });

  it("falls back to plain text when rich rendering throws", async () => {
    function Boom(): ReactElement {
      throw new Error("render failed");
    }

    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText="plain fallback">
          <Boom />
        </MessageRenderBoundary>,
      );
    });

    expect(container.textContent).toContain("plain fallback");
  });

  it("renders a structured user paste through the shared code block without losing the user role", async () => {
    await act(async () => {
      root.render(
        <MessageRenderBoundary
          fallbackText={"INFO 2026-07-03 10:00:00 boot\nERROR 2026-07-03 10:00:01 failed"}
        >
          <MessageContent
            role="user"
            text={"INFO 2026-07-03 10:00:00 boot\nERROR 2026-07-03 10:00:01 failed"}
            isStreaming={false}
          />
        </MessageRenderBoundary>,
      );
    });

    expect(container.querySelector(".code-block")).not.toBeNull();
    expect(container.textContent).toContain("ERROR 2026-07-03 10:00:01 failed");
  });

  it("renders mermaid code blocks as mermaid-block elements", async () => {
    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText={"```mermaid\nflowchart LR\nA-->B\n```"}>
          <MessageContent
            role="assistant"
            text={"```mermaid\nflowchart LR\nA-->B\n```"}
            isStreaming={false}
          />
        </MessageRenderBoundary>,
      );
    });

    await act(async () => {
      await wait(100);
    });

    expect(container.querySelector(".mermaid-block")).not.toBeNull();
    expect(container.querySelector(".code-block")).toBeNull();
  });

  it("shows provisional mermaid code block during streaming", async () => {
    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText={"```mermaid\nflowchart LR\nA-->B"}>
          <MessageContent
            role="assistant"
            text={"```mermaid\nflowchart LR\nA-->B"}
            isStreaming={true}
          />
        </MessageRenderBoundary>,
      );
    });

    // Provisional (unclosed) fence should render as CodeBlock with data-provisional="true"
    // This tests that streaming behavior is preserved
    expect(container.querySelector(".code-block")?.getAttribute("data-provisional")).toBe("true");
  });

  it("renders multiple mermaid blocks independently", async () => {
    const text = "```mermaid\nflowchart LR\nA-->B\n```\n\nSome text\n\n```mermaid\nflowchart TD\nC-->D\n```";
    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText={text}>
          <MessageContent
            role="assistant"
            text={text}
            isStreaming={false}
          />
        </MessageRenderBoundary>,
      );
    });

    await act(async () => {
      await wait(150);
    });

    expect(container.querySelectorAll(".mermaid-block")).toHaveLength(2);
  });

  it("routes mermaid and typescript blocks to correct components", async () => {
    const text = "```mermaid\nflowchart LR\nA-->B\n```\n\n```ts\nconst x = 1;\n```";
    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText={text}>
          <MessageContent
            role="assistant"
            text={text}
            isStreaming={false}
          />
        </MessageRenderBoundary>,
      );
    });

    await act(async () => {
      await wait(100);
    });

    expect(container.querySelectorAll(".mermaid-block")).toHaveLength(1);
    expect(container.querySelectorAll(".code-block")).toHaveLength(1);
  });

  it("renders GFM features and external link attributes", async () => {
    const text = [
      "- [x] task one",
      "- [ ] task two",
      "",
      "| A | B |",
      "| - | - |",
      "| 1 | 2 |",
      "",
      "[example](https://example.com)",
    ].join("\n");

    await act(async () => {
      root.render(
        <MessageRenderBoundary fallbackText={text}>
          <MessageContent
            role="assistant"
            text={text}
            isStreaming={false}
          />
        </MessageRenderBoundary>,
      );
    });

    const link = container.querySelector("a");
    // http(s) links now open in the in-app web preview (preventDefault), not a
    // new external window, so they no longer carry target/rel attributes.
    expect(link?.getAttribute("target")).toBeNull();
    expect(link?.getAttribute("rel")).toBeNull();
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("input[type='checkbox']")).not.toBeNull();
  });
});
