// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentFindBar } from "./ContentFindBar";
import {
  collectTextRanges,
  cycleMatchIndex,
  findMatchOffsets,
  isFindShortcutTargetAllowed,
  isInspectorFindShortcut,
} from "./content-find";

describe("findMatchOffsets", () => {
  it("returns case-insensitive non-overlapping matches", () => {
    expect(findMatchOffsets("Code code CODE", "code")).toEqual([
      { start: 0, end: 4 },
      { start: 5, end: 9 },
      { start: 10, end: 14 },
    ]);
  });

  it("returns nothing for a blank query", () => {
    expect(findMatchOffsets("code", "   ")).toEqual([]);
    expect(findMatchOffsets("code", "")).toEqual([]);
  });
});

describe("cycleMatchIndex", () => {
  it("wraps forward and backward", () => {
    expect(cycleMatchIndex(0, 3, -1)).toBe(2);
    expect(cycleMatchIndex(2, 3, 1)).toBe(0);
    expect(cycleMatchIndex(1, 3, 1)).toBe(2);
  });

  it("stays at zero when there are no matches", () => {
    expect(cycleMatchIndex(4, 0, 1)).toBe(0);
  });
});

describe("find shortcut targeting", () => {
  it("accepts cmd or ctrl F and rejects shifted or unmodified F", () => {
    expect(isInspectorFindShortcut({
      key: "f",
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    })).toBe(true);
    expect(isInspectorFindShortcut({
      key: "F",
      metaKey: false,
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
    })).toBe(true);
    expect(isInspectorFindShortcut({
      key: "f",
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: true,
    })).toBe(false);
    expect(isInspectorFindShortcut({
      key: "f",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    })).toBe(false);
  });

  it("allows the shortcut from the inspector and blocks foreign text fields", () => {
    const inspector = document.createElement("aside");
    inspector.className = "inspector";
    const field = document.createElement("input");
    inspector.appendChild(field);
    document.body.appendChild(inspector);
    expect(isFindShortcutTargetAllowed(field)).toBe(true);

    const composer = document.createElement("textarea");
    document.body.appendChild(composer);
    expect(isFindShortcutTargetAllowed(composer)).toBe(false);
    expect(isFindShortcutTargetAllowed(document.body)).toBe(true);

    inspector.remove();
    composer.remove();
  });
});

describe("collectTextRanges", () => {
  it("collects rendered text and skips line numbers and ignored regions", () => {
    const root = document.createElement("div");
    root.innerHTML = [
      "<p>Hello Code</p>",
      '<span class="file-code-line-number">12</span>',
      '<span class="diff-line-content">code wave</span>',
      '<span data-find-ignore>code</span>',
    ].join("");
    document.body.appendChild(root);

    const ranges = collectTextRanges(root, "code");
    expect(ranges.map((range) => range.toString())).toEqual(["Code", "code"]);
    root.remove();
  });
});

describe("ContentFindBar", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("cycles with enter and closes with escape", async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    const onCycle = vi.fn();
    const onClose = vi.fn();
    const onQueryChange = vi.fn();

    await act(async () => {
      root.render(
        <ContentFindBar
          query="code"
          focusNonce={1}
          announcement="1/2"
          placeholder="Find"
          closeLabel="Close find"
          onQueryChange={onQueryChange}
          onCycle={onCycle}
          onClose={onClose}
        />,
      );
    });

    const input = container.querySelector("input");
    if (!input) throw new Error("expected find input");
    expect(document.activeElement).toBe(input);
    expect(container.querySelector("[aria-live='polite']")?.textContent).toBe("1/2");

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onCycle).toHaveBeenCalledWith(1);

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter",
        shiftKey: true,
        bubbles: true,
      }));
    });
    expect(onCycle).toHaveBeenCalledWith(-1);

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalled();
  });
});
