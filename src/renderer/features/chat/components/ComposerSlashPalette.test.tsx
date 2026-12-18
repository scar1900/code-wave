// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerSlashPalette } from "./ComposerSlashPalette";

describe("ComposerSlashPalette", () => {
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

  it("renders slash command items", async () => {
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <ComposerSlashPalette
          commands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
          ]}
          onSelect={onSelect}
        />,
      );
    });

    expect(container.textContent).toContain("/plan");
    expect(container.textContent).not.toContain("Toggle plan mode");
  });
  it("renders no palette container when commands are empty", async () => {
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <ComposerSlashPalette commands={[]} onSelect={onSelect} />,
      );
    });

    expect(container.querySelector(".composer-palette")).toBeNull();
    expect(container.textContent).toBe("");
  });
});
