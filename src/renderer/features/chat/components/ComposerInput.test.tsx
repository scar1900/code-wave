// @vitest-environment jsdom

import { act, useState } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposerDraft } from "../composer-state";
import { ComposerInput } from "./ComposerInput";

describe("ComposerInput", () => {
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

  it("opens the slash palette when the user types /", async () => {
    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "/" }],
            selection: { segmentId: "text-1", offset: 1 },
            attachments: [],
          }}
          slashCommands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
          ]}
          roleAgents={[]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    expect(container.textContent).toContain("plan");
  });

  it("does not submit on Enter during IME composition", async () => {
    const onSubmit = vi.fn();

    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-0", text: "hello" }],
            selection: { segmentId: "text-0", offset: 5 },
            attachments: [],
          }}
          slashCommands={[]}
          roleAgents={[]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={vi.fn()}
          onSubmit={onSubmit}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    const textarea = container.querySelector("textarea");
    if (!textarea) throw new Error("textarea not found");

    // Start IME composition
    textarea.dispatchEvent(new CompositionEvent("compositionstart", { data: "ni", bubbles: true }));
    // Press Enter during composition — should NOT submit
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(onSubmit).not.toHaveBeenCalled();

    // End IME composition
    textarea.dispatchEvent(new CompositionEvent("compositionend", { data: "你", bubbles: true }));
    // Press Enter after composition — SHOULD submit
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });
  it("opens the slash palette when / is not at the start of text", async () => {
    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "hello /plan" }],
            selection: { segmentId: "text-1", offset: 12 },
            attachments: [],
          }}
          slashCommands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
          ]}
          roleAgents={[]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    expect(container.textContent).toContain("plan");
  });

  it("opens the role palette when @ is not at the start of text", async () => {
    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "hello @agent" }],
            selection: { segmentId: "text-1", offset: 13 },
            attachments: [],
          }}
          slashCommands={[]}
          roleAgents={[
            {
              name: "agent",
              kind: "agent",
              source: "bundled-agent",
              description: "An agent",
              availability: "available",
            },
          ]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    expect(container.textContent).toContain("agent");
  });

  it("filters role agents by text after @", async () => {
    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "@code" }],
            selection: { segmentId: "text-1", offset: 5 },
            attachments: [],
          }}
          slashCommands={[]}
          roleAgents={[
            {
              name: "coder",
              kind: "role",
              source: "runtime-role",
              description: "Coding role",
              availability: "available",
            },
            {
              name: "reviewer",
              kind: "role",
              source: "runtime-role",
              description: "Review role",
              availability: "available",
            },
          ]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    // "coder" matches "code", "reviewer" does not
    expect(container.textContent).toContain("coder");
    expect(container.textContent).not.toContain("reviewer");
  });

  it("selects first slash command on Tab", async () => {
    const onInsertSlash = vi.fn();

    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "/" }],
            selection: { segmentId: "text-1", offset: 1 },
            attachments: [],
          }}
          slashCommands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
            {
              name: "goal",
              description: "Set a goal",
              source: "builtin",
              availability: "available",
            },
          ]}
          roleAgents={[]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={onInsertSlash}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    const textarea = container.querySelector("textarea");
    if (!textarea) throw new Error("textarea not found");

    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));

    expect(onInsertSlash).toHaveBeenCalledOnce();
    expect(onInsertSlash).toHaveBeenCalledWith(
      expect.objectContaining({ name: "plan" }),
      expect.any(Number),
    );
  });

  it("selects first role agent on Tab", async () => {
    const onInsertRole = vi.fn();

    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "@" }],
            selection: { segmentId: "text-1", offset: 1 },
            attachments: [],
          }}
          slashCommands={[]}
          roleAgents={[
            {
              name: "coder",
              kind: "role",
              source: "runtime-role",
              description: "Coding role",
              availability: "available",
            },
            {
              name: "reviewer",
              kind: "role",
              source: "runtime-role",
              description: "Review role",
              availability: "available",
            },
          ]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={onInsertRole}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    const textarea = container.querySelector("textarea");
    if (!textarea) throw new Error("textarea not found");

    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));

    expect(onInsertRole).toHaveBeenCalledOnce();
    expect(onInsertRole).toHaveBeenCalledWith(
      expect.objectContaining({ name: "coder" }),
      expect.any(Number),
    );
  });

  it("passes triggerPos to onInsertSlash when / is mid-text", async () => {
    const onInsertSlash = vi.fn();

    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "hello /plan" }],
            selection: { segmentId: "text-1", offset: 12 },
            attachments: [],
          }}
          slashCommands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
          ]}
          roleAgents={[]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={onInsertSlash}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    const textarea = container.querySelector("textarea");
    if (!textarea) throw new Error("textarea not found");

    // Click the first palette item to simulate selection
    const paletteItem = container.querySelector(".composer-palette-item");
    if (!paletteItem) throw new Error("palette item not found");

    await act(async () => {
      (paletteItem as HTMLButtonElement).click();
    });

    expect(onInsertSlash).toHaveBeenCalledWith(
      expect.objectContaining({ name: "plan" }),
      6, // triggerPos = position of "/"
    );
  });

  it("hides slash palette when no slash command matches", async () => {
    const onSubmit = vi.fn();
    const onInsertSlash = vi.fn();

    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "/missing" }],
            selection: { segmentId: "text-1", offset: 8 },
            attachments: [],
          }}
          slashCommands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
          ]}
          roleAgents={[]}
          projectFiles={[]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={onInsertSlash}
          onInsertRole={vi.fn()}
          onSubmit={onSubmit}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    expect(container.querySelector(".composer-palette")).toBeNull();
    expect(container.textContent).not.toContain("No matching commands.");

    const textarea = container.querySelector("textarea");
    if (!textarea) throw new Error("textarea not found");

    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onInsertSlash).not.toHaveBeenCalled();
  });

  it("hides mention palette when no role, file, or session matches", async () => {
    const onSubmit = vi.fn();
    const onInsertRole = vi.fn();
    const onSelectMentionFile = vi.fn();
    const onSelectMentionSession = vi.fn();

    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "@missing" }],
            selection: { segmentId: "text-1", offset: 8 },
            attachments: [],
          }}
          slashCommands={[]}
          roleAgents={[
            {
              name: "coder",
              kind: "role",
              source: "runtime-role",
              description: "Coding role",
              availability: "available",
            },
          ]}
          projectFiles={["src/main.ts"]}
          sessions={[
            {
              sessionId: "s1",
              sessionFile: "/tmp/s1.jsonl",
              updatedAt: "2026-07-24T00:00:00.000Z",
              title: "Release planning",
              titleSource: "first-user-message",
              isCurrent: false,
            },
          ]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={onInsertRole}
          onSubmit={onSubmit}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={onSelectMentionFile}
          onSelectMentionSession={onSelectMentionSession}
        />,
      );
    });

    expect(container.querySelector(".composer-palette")).toBeNull();
    expect(container.textContent).not.toContain("No matching results.");

    const textarea = container.querySelector("textarea");
    if (!textarea) throw new Error("textarea not found");

    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onInsertRole).not.toHaveBeenCalled();
    expect(onSelectMentionFile).not.toHaveBeenCalled();
    expect(onSelectMentionSession).not.toHaveBeenCalled();
  });

  it("hides both palettes after a paste-style whole-text update with unmatched triggers", async () => {
    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [{ kind: "text", id: "text-1", text: "hello" }],
            selection: { segmentId: "text-1", offset: 5 },
            attachments: [],
          }}
          slashCommands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
          ]}
          roleAgents={[
            {
              name: "coder",
              kind: "role",
              source: "runtime-role",
              description: "Coding role",
              availability: "available",
            },
          ]}
          projectFiles={["src/main.ts"]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    expect(container.querySelector(".composer-palette")).toBeNull();

    await act(async () => {
      root.render(
        <ComposerInput
          draft={{
            segments: [
              {
                kind: "text",
                id: "text-1",
                text: "See https://example.invalid/unmatched-path and name@unmatched.invalid",
              },
            ],
            selection: {
              segmentId: "text-1",
              offset:
                "See https://example.invalid/unmatched-path and name@unmatched.invalid".length,
            },
            attachments: [],
          }}
          slashCommands={[
            {
              name: "plan",
              description: "Toggle plan mode",
              source: "builtin",
              availability: "available",
            },
          ]}
          roleAgents={[
            {
              name: "coder",
              kind: "role",
              source: "runtime-role",
              description: "Coding role",
              availability: "available",
            },
          ]}
          projectFiles={["src/main.ts"]}
          sessions={[]}
          onDraftChange={vi.fn()}
          onInsertSlash={vi.fn()}
          onInsertRole={vi.fn()}
          onSubmit={vi.fn()}
          onAddAttachments={vi.fn()}
          onSelectMentionFile={vi.fn()}
          onSelectMentionSession={vi.fn()}
        />,
      );
    });

    expect(container.querySelector(".composer-palette")).toBeNull();
    expect(container.textContent).not.toContain("No matching commands.");
    expect(container.textContent).not.toContain("No matching results.");
  });
});

describe("ComposerInput auto-size", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let observerCallbacks: ResizeObserverCallback[] = [];
  let restore: () => void = () => {};

  type RectSpec = { top: number };

  // Stubs getBoundingClientRect (matched against the closest class chain),
  // scrollHeight (matched against the textarea's value), and ResizeObserver.
  // scrollHeight must be >= 56 for content textareas; real textareas never report
  // less than their one-row height. Everything is restored in afterEach so the
  // interaction tests above stay clean.
  function stubGeometry(rects: Array<[string, RectSpec]>, scrollHeights: Array<[string, number]>) {
    const OriginalResizeObserver = globalThis.ResizeObserver;
    const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
    const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    Element.prototype.getBoundingClientRect = function (this: Element) {
      for (const [className, spec] of rects) {
        if (this.closest(`.${className}`)) return rectFor(spec.top);
      }
      return originalGetBoundingClientRect.call(this);
    };

    Object.defineProperty(Element.prototype, "scrollHeight", {
      configurable: true,
      get(this: Element) {
        if (this instanceof HTMLTextAreaElement) {
          for (const [marker, height] of scrollHeights) {
            if (this.value.includes(marker)) return height;
          }
        }
        return 0;
      },
    });

    const prevRestore = restore;
    restore = () => {
      prevRestore();
      globalThis.ResizeObserver = OriginalResizeObserver;
      Element.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      if (scrollHeightDescriptor) {
        Object.defineProperty(Element.prototype, "scrollHeight", scrollHeightDescriptor);
      } else {
        delete (Element.prototype as unknown as Record<string, unknown>).scrollHeight;
      }
    };
  }

  function rectFor(top: number): DOMRect {
    return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  }

  function setRect(className: string, spec: RectSpec) {
    const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.classList.contains(className)) return rectFor(spec.top);
      return originalGetBoundingClientRect.call(this);
    };
  }

  function renderComposer(jsx: React.ReactElement) {
    return act(async () => {
      root.render(jsx);
    });
  }

  function composerInput(draft: React.ComponentProps<typeof ComposerInput>["draft"]) {
    return (
      <ComposerInput
        draft={draft}
        slashCommands={[]}
        roleAgents={[]}
        projectFiles={[]}
        sessions={[]}
        onDraftChange={vi.fn()}
        onInsertSlash={vi.fn()}
        onInsertRole={vi.fn()}
        onSubmit={vi.fn()}
        onAddAttachments={vi.fn()}
        onSelectMentionFile={vi.fn()}
        onSelectMentionSession={vi.fn()}
      />
    );
  }

  function textDraft(text: string, id = "text-0") {
    return {
      segments: [{ kind: "text" as const, id, text }],
      selection: { segmentId: id, offset: text.length },
      attachments: [],
    };
  }

  function textareaStates() {
    return Array.from(container.querySelectorAll("textarea")).map((t) => ({
      height: t.style.height,
      overflowY: t.style.overflowY,
    }));
  }


  // observerCallbacks is reset in beforeEach, so the latest entry is the
  // ResizeObserver created by the current test's render.
  function triggerResize() {
    const callback = observerCallbacks.at(-1);
    if (!callback) throw new Error("ResizeObserver was not created by this test");
    callback([], {} as ResizeObserver);
  }

  beforeEach(() => {
    observerCallbacks = [];
    restore = () => {};
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    restore();
    restore = () => {};
    observerCallbacks = [];
    act(() => root.unmount());
    container.remove();
  });

  it("keeps an empty draft at the 56px baseline", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [["", 56]],
    );

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft(""))}</div>
      </div>,
    );

    expect(Array.from(container.querySelectorAll("textarea")).map((t) => t.value)).toEqual([""]);
    expect(textareaStates()).toEqual([{ height: "56px", overflowY: "hidden" }]);
  });

  it("matches scrollHeight with hidden overflow when the natural height fits the budget", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [["short", 80]],
    );

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft("short draft"))}</div>
      </div>,
    );

    expect(textareaStates()).toEqual([{ height: "80px", overflowY: "hidden" }]);
  });

  it("truncates an empty-session draft at the baseline plus twice the top margin", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [["long", 700]],
    );

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft("long draft"))}</div>
      </div>,
    );

    // margin = 400 - 100 - 24 = 276; budget = 56 + 2 * 276 = 608 < 700 → truncated, overflow auto
    expect(textareaStates()).toEqual([{ height: "608px", overflowY: "auto" }]);
  });

  it("lets an empty-session draft exceed the baseline plus one margin", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [["long", 400]],
    );

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft("long draft"))}</div>
      </div>,
    );

    // 1x cap would be 56 + 276 = 332 < 400; the 2x budget 608 leaves room for all 400px
    expect(textareaStates()).toEqual([{ height: "400px", overflowY: "hidden" }]);
  });

  it("truncates a standard-session draft at the baseline plus the top margin", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["chat-stage-body", { top: 100 }],
      ],
      [["long", 700]],
    );

    await renderComposer(
      <>
        <div className="chat-stage-body" />
        <div className="composer">{composerInput(textDraft("long draft"))}</div>
      </>,
    );

    // margin = 276; budget = 56 + 276 = 332 < 700 → truncated, overflow auto
    expect(textareaStates()).toEqual([{ height: "332px", overflowY: "auto" }]);
  });

  it("shrinks back to 56px when the draft text shortens", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [
        ["long", 700],
        ["x", 56],
      ],
    );

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft("long draft"))}</div>
      </div>,
    );
    expect(textareaStates()).toEqual([{ height: "608px", overflowY: "auto" }]);

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft("x"))}</div>
      </div>,
    );

    expect(textareaStates()).toEqual([{ height: "56px", overflowY: "hidden" }]);
  });

  it("recomputes heights from updated geometry when ResizeObserver fires", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [["long", 700]],
    );

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft("long draft"))}</div>
      </div>,
    );
    expect(textareaStates()).toEqual([{ height: "608px", overflowY: "auto" }]);

    // Welcome stage shrinks: top moves 100 → 300, composer top stays 400
    setRect("welcome-stage", { top: 300 });
    act(() => {
      triggerResize();
    });

    // margin = 400 - 300 - 24 = 76; budget = 56 + 2 * 76 = 208 < 700 → truncated
    expect(textareaStates()).toEqual([{ height: "208px", overflowY: "auto" }]);
  });

  it("keeps every textarea within the shared budget with a token and multiple text segments", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["chat-stage-body", { top: 100 }],
      ],
      [
        ["aaa", 300],
        ["bbb", 500],
      ],
    );

    await renderComposer(
      <>
        <div className="chat-stage-body" />
        <div className="composer">
          {composerInput({
            segments: [
              { kind: "text", id: "text-1", text: "aaa" },
              {
                kind: "slash-command",
                id: "token-1",
                commandName: "plan",
                displayLabel: "plan",
                source: "builtin",
              },
              { kind: "text", id: "text-2", text: "bbb" },
            ],
            selection: { segmentId: "text-2", offset: 3 },
            attachments: [],
          })}
        </div>
      </>,
    );

    // baseline = 56 * 2 = 112; margin = 276; budget = 388
    // text-1: 56 + min(300 - 56, 276) = 300 (fits, hidden); text-2 gets the rest and is truncated
    expect(Array.from(container.querySelectorAll("textarea")).map((t) => t.value)).toEqual(["aaa", "bbb"]);
    const states = textareaStates();
    expect(states).toEqual([
      { height: "300px", overflowY: "hidden" },
      { height: "88px", overflowY: "auto" },
    ]);
    const total = states.reduce((sum, s) => sum + parseFloat(s.height), 0);
    expect(total).toBeLessThanOrEqual(388);
    expect(states.some((s) => s.overflowY === "auto")).toBe(true);
  });

  it("resets height to auto before measuring scrollHeight for a multi-line empty-session draft", async () => {
    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [],
    );

    // Model real Chromium behavior: scrollHeight reflects the *current* layout
    // box, so a textarea already pinned at a fixed height reports that height,
    // not the natural content height. Only when the style is reset to "auto"
    // does the natural multi-line height (240) become observable. The old
    // implementation read scrollHeight while height was still the 56px baseline,
    // so it would stay stuck at 56px here.
    const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", {
      configurable: true,
      get(this: Element) {
        if (this instanceof HTMLTextAreaElement) {
          return this.style.height === "auto" ? 240 : 56;
        }
        return 0;
      },
    });
    // Chain into the suite restore *before* it: we first put back the
    // descriptor we replaced (stubGeometry's stub), then stubGeometry's own
    // restore puts back the true original. Running prevRestore() first would
    // leave stubGeometry's stub installed afterwards.
    const prevRestore = restore;
    restore = () => {
      if (scrollHeightDescriptor) {
        Object.defineProperty(Element.prototype, "scrollHeight", scrollHeightDescriptor);
      } else {
        delete (Element.prototype as unknown as Record<string, unknown>).scrollHeight;
      }
      prevRestore();
    };

    await renderComposer(
      <div className="welcome-stage">
        <div className="composer">{composerInput(textDraft("eighteen lines of pasted transcript"))}</div>
      </div>,
    );

    // margin = 276; budget = 608 ≥ 240 → natural height applies, overflow hidden
    expect(textareaStates()).toEqual([{ height: "240px", overflowY: "hidden" }]);
  });

  it("recomputes height from the controlled draft after onDraftChange re-renders", async () => {
    // Models real Chromium layout timing: scrollHeight reflects the *current*
    // layout box, and a textarea whose value just changed needs one reflow
    // before the browser reports the new natural height. Returning 56 while
    // the text is long emulates "the value committed but layout has not run
    // yet"; once the frame is pumped below (flushRaf) the natural 240px
    // becomes observable.
    const longText = "eighteen lines of pasted transcript";
    let layoutSettled = false;

    // Controllable rAF stub: the component's rAF fallback only fires when the
    // test explicitly pumps the queue, so "the frame ran" is an observable,
    // deterministic step instead of relying on jsdom's ~16ms timer ever
    // winning the race against our own awaits.
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCancelRaf = globalThis.cancelAnimationFrame;
    let rafId = 0;
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = ++rafId;
      rafCallbacks.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      rafCallbacks.delete(id);
    }) as typeof cancelAnimationFrame;
    const flushRaf = () => {
      const callbacks = Array.from(rafCallbacks.values());
      rafCallbacks.clear();
      for (const cb of callbacks) cb(0);
    };
    const prevRafRestore = restore;
    restore = () => {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCancelRaf;
      rafCallbacks.clear();
      prevRafRestore();
    };

    stubGeometry(
      [
        ["composer", { top: 400 }],
        ["welcome-stage", { top: 100 }],
      ],
      [],
    );
    const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", {
      configurable: true,
      get(this: Element) {
        if (this instanceof HTMLTextAreaElement) {
          if (this.value.length === 0) return 56;
          return layoutSettled ? 240 : 56;
        }
        return 0;
      },
    });
    const prevRestore = restore;
    restore = () => {
      if (scrollHeightDescriptor) {
        Object.defineProperty(Element.prototype, "scrollHeight", scrollHeightDescriptor);
      } else {
        delete (Element.prototype as unknown as Record<string, unknown>).scrollHeight;
      }
      prevRestore();
    };

    // Controlled harness: captures the draft handed to onDraftChange and
    // re-renders the ComposerInput with it, exactly like the zustand store.
    let updateDraft: React.Dispatch<React.SetStateAction<ComposerDraft>> | null = null;
    function ControlledComposer() {
      const [draft, setDraft] = useState<ComposerDraft>(() => textDraft(""));
      updateDraft = setDraft;
      return (
        <div className="welcome-stage">
          <div className="composer">
            <ComposerInput
              draft={draft}
              slashCommands={[]}
              roleAgents={[]}
              projectFiles={[]}
              sessions={[]}
              onDraftChange={setDraft}
              onInsertSlash={vi.fn()}
              onInsertRole={vi.fn()}
              onSubmit={vi.fn()}
              onAddAttachments={vi.fn()}
              onSelectMentionFile={vi.fn()}
              onSelectMentionSession={vi.fn()}
            />
          </div>
        </div>
      );
    }

    await renderComposer(<ControlledComposer />);

    const textarea = container.querySelector("textarea");
    expect(textarea).not.toBeNull();
    expect(textarea!.value).toBe("");
    expect(textareaStates()).toEqual([{ height: "56px", overflowY: "hidden" }]);

    await act(async () => {
      if (!updateDraft) throw new Error("ControlledComposer did not mount");
      updateDraft(textDraft(longText));
    });

    // The controlled draft has been fed back in; the textarea shows the long text.
    expect(textarea!.value).toBe(longText);

    // 模拟回流完成：布局标志在组件兜底帧之前切换，随后 pump rAF 队列，
    // 组件在帧回调里读取到的即是自然高度。
    layoutSettled = true;
    await act(async () => {
      flushRaf();
    });

    // margin = 400 - 100 - 24 = 276; budget = 56 + 2 * 276 = 608 ≥ 240 → the
    // textarea must grow to its natural height. With the old effect deps the
    // re-measure never happened and this stays stuck at the 56px baseline.
    expect(textareaStates()).toEqual([{ height: "240px", overflowY: "hidden" }]);

    // Shortening the draft through the same controlled path restores 56px.
    await act(async () => {
      if (!updateDraft) throw new Error("ControlledComposer did not mount");
      updateDraft(textDraft("x"));
    });
    layoutSettled = false;
    await act(async () => {
      flushRaf();
    });

    expect(textarea!.value).toBe("x");
    expect(textareaStates()).toEqual([{ height: "56px", overflowY: "hidden" }]);
  });
});
