import { describe, expect, it } from "vitest";
import {
  addAttachment,
  appendTextToComposerDraft,
  createInitialComposerDraft,
  insertSlashToken,
  insertRoleToken,
  removeAttachment,
  removePreviousSegment,
  serializeComposerForSend,
} from "./composer-state";
import type { AttachmentStat } from "@shared/contracts/ipc";
import type { ComposerDraft } from "./composer-state";

function makeStat(overrides: Partial<AttachmentStat> = {}): AttachmentStat {
  return {
    path: "/tmp/foo.txt",
    basename: "foo.txt",
    category: "file",
    sizeBytes: 100,
    ...overrides,
  };
}

describe("createInitialComposerDraft", () => {
  it("returns draft with empty attachments array", () => {
    const draft = createInitialComposerDraft();
    expect(draft.attachments).toEqual([]);
  });
});

describe("addAttachment", () => {
  it("appends a new attachment with a generated id", () => {
    const draft = createInitialComposerDraft();
    const next = addAttachment(draft, makeStat({ path: "/tmp/a.txt" }));
    expect(next.attachments).toHaveLength(1);
    expect(next.attachments[0].path).toBe("/tmp/a.txt");
    expect(typeof next.attachments[0].id).toBe("string");
  });

  it("dedupes by path when same path added twice", () => {
    const draft = createInitialComposerDraft();
    const once = addAttachment(draft, makeStat({ path: "/tmp/a.txt" }));
    const twice = addAttachment(once, makeStat({ path: "/tmp/a.txt" }));
    expect(twice.attachments).toHaveLength(1);
  });

  it("preserves existing segments and selection", () => {
    const draft = {
      segments: [
        {
          kind: "text" as const,
          id: "text-0",
          text: "hello",
        },
      ],
      attachments: [] as ReturnType<typeof createInitialComposerDraft>["attachments"],
      selection: { segmentId: "text-0", offset: 5 },
    };
    const next = addAttachment(draft, makeStat({ path: "/tmp/a.txt" }));
    expect(next.segments).toEqual(draft.segments);
    expect(next.selection).toEqual(draft.selection);
  });
});

describe("removeAttachment", () => {
  it("filters by id and preserves order", () => {
    const draft = createInitialComposerDraft();
    const withTwo = [
      addAttachment(draft, makeStat({ path: "/tmp/a.txt" })),
      addAttachment(
        { ...draft, attachments: addAttachment(draft, makeStat({ path: "/tmp/a.txt" })).attachments },
        makeStat({ path: "/tmp/b.txt" }),
      ),
    ][1];
    const firstId = withTwo.attachments[0].id;
    const next = removeAttachment(withTwo, firstId);
    expect(next.attachments).toHaveLength(1);
    expect(next.attachments[0].path).toBe("/tmp/b.txt");
  });

  it("is a no-op when id not found", () => {
    const draft = createInitialComposerDraft();
    const withOne = addAttachment(draft, makeStat({ path: "/tmp/a.txt" }));
    const next = removeAttachment(withOne, "does-not-exist");
    expect(next.attachments).toHaveLength(1);
  });
});

describe("serializeComposerForSend", () => {
  it("returns null when text and attachments are empty", () => {
    expect(serializeComposerForSend(createInitialComposerDraft())).toBeNull();
  });

  it("returns null when segments are all empty text", () => {
    const draft = createInitialComposerDraft();
    expect(serializeComposerForSend(draft)).toBeNull();
  });

  it("serializes text-only draft without Attachments header", () => {
    const result = serializeComposerForSend({
      segments: [{ kind: "text", id: "text-1", text: "hello" }],
      attachments: [],
      selection: { segmentId: "text-1", offset: 5 },
    });
    expect(result).toEqual({ text: "hello", images: [] });
  });

  it("appends Attachments list with file/folder labels", () => {
    const result = serializeComposerForSend({
      segments: [{ kind: "text", id: "text-1", text: "look" }],
      attachments: [
        {
          id: "a1",
          path: "/tmp/a.txt",
          basename: "a.txt",
          category: "file",
          sizeBytes: 1,
        },
        {
          id: "a2",
          path: "/tmp/dir",
          basename: "dir",
          category: "folder",
          sizeBytes: 0,
        },
      ],
      selection: { segmentId: "text-1", offset: 4 },
    });
    expect(result?.text).toBe("look\n\nAttachments:\n- /tmp/a.txt (file)\n- /tmp/dir (folder)");
    expect(result?.images).toEqual([]);
  });

  it("includes image-inline path in Attachments and emits ImageContent", () => {
    const result = serializeComposerForSend({
      segments: [{ kind: "text", id: "text-1", text: "see" }],
      attachments: [
        {
          id: "a1",
          path: "/tmp/a.png",
          basename: "a.png",
          category: "image-inline",
          mime: "image/png",
          sizeBytes: 100,
          imageData: "BASE64_A",
        },
        {
          id: "a2",
          path: "/tmp/big.png",
          basename: "big.png",
          category: "image-ref",
          mime: "image/png",
          sizeBytes: 999,
        },
      ],
      selection: { segmentId: "text-1", offset: 3 },
    });
    expect(result?.text).toBe(
      "see\n\nAttachments:\n- /tmp/a.png (image)\n- /tmp/big.png (image)",
    );
    expect(result?.images).toEqual([
      { type: "image", data: "BASE64_A", mimeType: "image/png" },
    ]);
  });

  it("combines role prelude + text + attachments in correct order", () => {
    const result = serializeComposerForSend({
      segments: [
        {
          kind: "agent-role",
          id: "role-1",
          name: "designer",
          tokenType: "role",
          source: "runtime-role",
        },
        { kind: "text", id: "text-1", text: "Review the layout." },
      ],
      attachments: [
        {
          id: "a1",
          path: "/tmp/spec.md",
          basename: "spec.md",
          category: "file",
          sizeBytes: 1,
        },
      ],
      selection: { segmentId: "text-1", offset: 18 },
    });
    expect(result?.text).toBe(
      "Use the designer role for this request.\n\nReview the layout.\n\nAttachments:\n- /tmp/spec.md (file)",
    );
    expect(result?.images).toEqual([]);
  });

  it("marks image-ref (>5MB image) as image in Attachments list", () => {
    const result = serializeComposerForSend({
      segments: [{ kind: "text", id: "text-1", text: "x" }],
      attachments: [
        {
          id: "a1",
          path: "/tmp/huge.png",
          basename: "huge.png",
          category: "image-ref",
          mime: "image/png",
          sizeBytes: 6 * 1024 * 1024,
        },
      ],
      selection: { segmentId: "text-1", offset: 1 },
    });
    expect(result?.text).toBe("x\n\nAttachments:\n- /tmp/huge.png (image)");
    expect(result?.images).toEqual([]);
  });

  it("includes image path in Attachments when only inline image is attached", () => {
    const result = serializeComposerForSend({
      segments: [{ kind: "text", id: "text-0", text: "" }],
      attachments: [
        {
          id: "a1",
          path: "/tmp/a.png",
          basename: "a.png",
          category: "image-inline",
          mime: "image/png",
          sizeBytes: 100,
          imageData: "BASE64_A",
        },
      ],
      selection: { segmentId: "text-0", offset: 0 },
    });
    expect(result?.text).toBe("Attachments:\n- /tmp/a.png (image)");
    expect(result?.images).toEqual([
      { type: "image", data: "BASE64_A", mimeType: "image/png" },
    ]);
  });
});

describe("insertSlashToken", () => {
  it("inserts a slash token and preserves trailing text entry", () => {
    const draft = createInitialComposerDraft();
    const next = insertSlashToken(draft, {
      kind: "slash-command",
      id: "token-1",
      commandName: "goal",
      displayLabel: "/goal",
      source: "builtin",
      inlineHint: "[objective]",
    });

    expect(next.segments[0]).toMatchObject({
      kind: "slash-command",
      commandName: "goal",
    });
    expect(next.segments[1]).toMatchObject({ kind: "text", text: "" });
  });

  it("preserves existing slash tokens — multiple skills allowed", () => {
    // Draft already has one slash token; user types "/" again in the tail.
    const draft: ComposerDraft = {
      segments: [
        { kind: "slash-command", id: "token-1", commandName: "goal", displayLabel: "/goal", source: "builtin" },
        { kind: "text", id: "token-1-tail", text: "/rev" },
      ],
      attachments: [],
      selection: { segmentId: "token-1-tail", offset: 4 },
    };
    const next = insertSlashToken(draft, {
      kind: "slash-command",
      id: "token-2",
      commandName: "review",
      displayLabel: "/review",
      source: "builtin",
    });

    // Both tokens present, old token preserved.
    expect(next.segments).toHaveLength(3);
    expect(next.segments[0]).toMatchObject({ kind: "slash-command", commandName: "goal" });
    expect(next.segments[1]).toMatchObject({ kind: "slash-command", commandName: "review" });
    expect(next.segments[2]).toMatchObject({ kind: "text", text: "" });
    // Selection moves to the new tail.
    expect(next.selection.segmentId).toBe("token-2-tail");
  });

  it("preserves an existing role token when inserting a slash", () => {
    const draft: ComposerDraft = {
      segments: [
        { kind: "agent-role", id: "role-1", name: "designer", tokenType: "role", source: "runtime-role" },
        { kind: "text", id: "role-1-tail", text: "/goal" },
      ],
      attachments: [],
      selection: { segmentId: "role-1-tail", offset: 5 },
    };
    const next = insertSlashToken(draft, {
      kind: "slash-command",
      id: "slash-1",
      commandName: "goal",
      displayLabel: "/goal",
      source: "builtin",
    });

    expect(next.segments).toHaveLength(3);
    expect(next.segments[0]).toMatchObject({ kind: "agent-role", name: "designer" });
    expect(next.segments[1]).toMatchObject({ kind: "slash-command", commandName: "goal" });
    expect(next.segments[2]).toMatchObject({ kind: "text", text: "" });
  });
});
describe("insertSlashToken — mid-text trigger", () => {
  it("merges the mid-text prefix into a single tail segment (no second textarea)", () => {
    const draft: ComposerDraft = {
      segments: [{ kind: "text", id: "text-0", text: "帮我写/goal" }],
      attachments: [],
      selection: { segmentId: "text-0", offset: 8 },
    };
    const next = insertSlashToken(
      draft,
      {
        kind: "slash-command",
        id: "token-1",
        commandName: "goal",
        displayLabel: "/goal",
        source: "builtin",
      },
      3,
    );
    expect(next.segments).toHaveLength(2);
    expect(next.segments[0]).toMatchObject({ kind: "slash-command", commandName: "goal" });
    expect(next.segments[1]).toMatchObject({ kind: "text", id: "token-1-tail", text: "帮我写" });
    expect(next.selection).toEqual({ segmentId: "token-1-tail", offset: 3 });
    // Exactly one text segment — the composer renders one <textarea>.
    expect(next.segments.filter((s) => s.kind === "text")).toHaveLength(1);
  });

  it("insertRoleToken merges the mid-text prefix the same way", () => {
    const draft: ComposerDraft = {
      segments: [{ kind: "text", id: "text-0", text: "帮我写@cod" }],
      attachments: [],
      selection: { segmentId: "text-0", offset: 8 },
    };
    const next = insertRoleToken(
      draft,
      {
        kind: "agent-role",
        id: "role-1",
        name: "coder",
        tokenType: "agent",
        source: "runtime-role",
      },
      3,
    );
    expect(next.segments).toHaveLength(2);
    expect(next.segments[0]).toMatchObject({ kind: "agent-role", name: "coder" });
    expect(next.segments[1]).toMatchObject({ kind: "text", id: "role-1-tail", text: "帮我写" });
    expect(next.selection).toEqual({ segmentId: "role-1-tail", offset: 3 });
    expect(next.segments.filter((s) => s.kind === "text")).toHaveLength(1);
  });

  it("serializes a mid-text insert as \"/cmd\" followed by the preserved prefix", () => {
    const draft: ComposerDraft = {
      segments: [
        { kind: "slash-command", id: "token-1", commandName: "goal", displayLabel: "/goal", source: "builtin" },
        { kind: "text", id: "token-1-tail", text: "帮我写" },
      ],
      attachments: [],
      selection: { segmentId: "token-1-tail", offset: 3 },
    };
    expect(serializeComposerForSend(draft)?.text).toBe("/goal帮我写");
  });
});

describe("insertRoleToken", () => {
  it("replaces an existing role token — only one role at a time", () => {
    const draft: ComposerDraft = {
      segments: [
        { kind: "agent-role", id: "role-1", name: "designer", tokenType: "role", source: "runtime-role" },
        { kind: "text", id: "role-1-tail", text: "@rev" },
      ],
      attachments: [],
      selection: { segmentId: "role-1-tail", offset: 4 },
    };
    const next = insertRoleToken(draft, {
      kind: "agent-role",
      id: "role-2",
      name: "reviewer",
      tokenType: "role",
      source: "runtime-role",
    });

    // Old role removed, new role in its place.
    const roles = next.segments.filter((s) => s.kind === "agent-role");
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({ name: "reviewer" });
  });

  it("preserves existing slash tokens when changing the role", () => {
    const draft: ComposerDraft = {
      segments: [
        { kind: "slash-command", id: "token-1", commandName: "goal", displayLabel: "/goal", source: "builtin" },
        { kind: "agent-role", id: "role-1", name: "designer", tokenType: "role", source: "runtime-role" },
        { kind: "text", id: "role-1-tail", text: "@rev" },
      ],
      attachments: [],
      selection: { segmentId: "role-1-tail", offset: 4 },
    };
    const next = insertRoleToken(draft, {
      kind: "agent-role",
      id: "role-2",
      name: "reviewer",
      tokenType: "role",
      source: "runtime-role",
    });

    // Slash token preserved.
    expect(next.segments.some((s) => s.kind === "slash-command" && s.commandName === "goal")).toBe(true);
    // Only one role.
    const roles = next.segments.filter((s) => s.kind === "agent-role");
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({ name: "reviewer" });
  });
});

describe("removePreviousSegment", () => {
  it("backspace deletes the previous chip when the current text segment is empty", () => {
    const draft = {
      segments: [
        { kind: "slash-command" as const, id: "token-1", commandName: "goal", displayLabel: "/goal", source: "builtin" as const },
        { kind: "text" as const, id: "text-1", text: "" },
      ],
      attachments: [] as ReturnType<typeof createInitialComposerDraft>["attachments"],
      selection: { segmentId: "text-1", offset: 0 },
    };

    const next = removePreviousSegment(draft);
    expect(next.segments).toEqual([{ kind: "text", id: "text-1", text: "" }]);
  });
});

describe("appendTextToComposerDraft", () => {
  it("appends to an empty draft and moves selection to the end", () => {
    const next = appendTextToComposerDraft(
      createInitialComposerDraft(),
      "page title: Home",
    );
    expect(next.segments).toEqual([
      { kind: "text", id: "text-0", text: "page title: Home" },
    ]);
    expect(next.selection).toEqual({
      segmentId: "text-0",
      offset: "page title: Home".length,
    });
  });

  it("prepends a newline when existing text is non-empty and has no trailing newline", () => {
    const draft: ComposerDraft = {
      segments: [{ kind: "text", id: "text-0", text: "hello" }],
      attachments: [],
      selection: { segmentId: "text-0", offset: 5 },
    };
    const next = appendTextToComposerDraft(draft, "world");
    expect(next.segments[0]).toMatchObject({ kind: "text", text: "hello\nworld" });
    expect(next.selection).toEqual({
      segmentId: "text-0",
      offset: "hello\nworld".length,
    });
  });

  it("appends directly when existing text already ends with a newline", () => {
    const draft: ComposerDraft = {
      segments: [{ kind: "text", id: "text-0", text: "line 1\n" }],
      attachments: [],
      selection: { segmentId: "text-0", offset: 7 },
    };
    const next = appendTextToComposerDraft(draft, "line 2");
    expect(next.segments[0]).toMatchObject({ kind: "text", text: "line 1\nline 2" });
    expect(next.selection).toEqual({
      segmentId: "text-0",
      offset: "line 1\nline 2".length,
    });
  });

  it("pushes a new text segment when the draft has no text segment", () => {
    const draft: ComposerDraft = {
      segments: [
        {
          kind: "slash-command",
          id: "slash-goal",
          commandName: "goal",
          displayLabel: "/goal",
          source: "builtin",
        },
      ],
      attachments: [],
      selection: { segmentId: "slash-goal", offset: 0 },
    };
    const next = appendTextToComposerDraft(draft, "describe this");
    expect(next.segments).toHaveLength(2);
    expect(next.segments[1]).toEqual({
      kind: "text",
      id: "text-1",
      text: "describe this",
    });
    expect(next.selection).toEqual({
      segmentId: "text-1",
      offset: "describe this".length,
    });
  });

  it("targets the last text segment and leaves attachments untouched", () => {
    const draft: ComposerDraft = {
      segments: [
        { kind: "text", id: "text-1", text: "first" },
        {
          kind: "skill",
          id: "skill-build",
          commandName: "build",
          displayLabel: "/build",
        },
        { kind: "text", id: "text-2", text: "last" },
      ],
      attachments: [
        {
          id: "a1",
          path: "/tmp/a.txt",
          basename: "a.txt",
          category: "file",
          sizeBytes: 1,
        },
      ],
      selection: { segmentId: "text-2", offset: 4 },
    };
    const next = appendTextToComposerDraft(draft, "more");
    expect(next.segments[0]).toMatchObject({ kind: "text", text: "first" });
    expect(next.segments[2]).toMatchObject({ kind: "text", text: "last\nmore" });
    expect(next.attachments).toEqual(draft.attachments);
    expect(next.selection).toEqual({
      segmentId: "text-2",
      offset: "last\nmore".length,
    });
  });
});
