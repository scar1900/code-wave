// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerRolePalette } from "./ComposerRolePalette";

describe("ComposerRolePalette", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders role/agent items", async () => {
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <ComposerRolePalette
          items={[
            {
              name: "reviewer",
              kind: "role",
              source: "runtime-role",
              description: "Code reviewer",
              availability: "available",
            },
          ]}
          onSelect={onSelect}
          emptyLabel="No matching roles."
        />,
      );
    });

    expect(container.textContent).toContain("reviewer");
    expect(container.textContent).toContain("Code reviewer");
  });
});
