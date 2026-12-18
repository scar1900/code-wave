// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MermaidBlock } from "./MermaidBlock";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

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

function wait(ms = 50): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("MermaidBlock", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let originalRandomUUID: typeof crypto.randomUUID;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    originalRandomUUID = crypto.randomUUID;
    crypto.randomUUID = vi.fn(() => "test-uuid-123") as unknown as typeof crypto.randomUUID;
  });

  afterEach(() => {
    act(() => root.unmount());
    crypto.randomUUID = originalRandomUUID;
  });

  it("renders an SVG element for valid mermaid syntax", async () => {
    await act(async () => {
      root.render(<MermaidBlock code="flowchart LR\nA-->B" />);
    });

    await act(async () => {
      await wait(100);
    });

    expect(container.querySelector(".mermaid-block svg")).not.toBeNull();
  });

  it("falls back to CodeBlock for invalid mermaid syntax", async () => {
    await act(async () => {
      root.render(<MermaidBlock code="INVALID SYNTAX" />);
    });

    await act(async () => {
      await wait(100);
    });

    expect(container.querySelector(".code-block")).not.toBeNull();
    expect(container.textContent).toContain("INVALID SYNTAX");
  });

  it("falls back to CodeBlock for empty code", async () => {
    await act(async () => {
      root.render(<MermaidBlock code="" />);
    });

    await act(async () => {
      await wait(100);
    });

    expect(container.querySelector(".code-block")).not.toBeNull();
  });

  it("shows loading placeholder while rendering", async () => {
    await act(async () => {
      root.render(<MermaidBlock code="flowchart LR\nA-->B" />);
    });

    expect(container.textContent).toContain("Rendering diagram");
  });

  it("renders multiple instances with unique IDs", async () => {
    let callCount = 0;
    crypto.randomUUID = vi.fn(() => {
      callCount++;
      return `test-uuid-${callCount}`;
    }) as unknown as typeof crypto.randomUUID;

    await act(async () => {
      root.render(
        <>
          <MermaidBlock code="flowchart LR\nA-->B" />
          <MermaidBlock code="flowchart LR\nC-->D" />
        </>,
      );
    });

    await act(async () => {
      await wait(150);
    });

    const svgs = container.querySelectorAll(".mermaid-block svg");
    expect(svgs).toHaveLength(2);
    expect(callCount).toBe(2);
  });
});
