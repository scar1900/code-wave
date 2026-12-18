import type {
  AgentRoleToken,
  Attachment,
  AttachmentStat,
  ComposerSegment,
  ImageContent,
  SessionControlsState,
  SkillToken,
  SlashCommandToken,
} from "@shared/contracts/ipc";

export type ComposerDraft = {
  segments: ComposerSegment[];
  attachments: Attachment[];
  pendingAttachmentReads?: string[];
  selection: {
    segmentId: string;
    offset: number;
  };
};

export function createInitialComposerDraft(): ComposerDraft {
  return {
    segments: [{ kind: "text", id: "text-0", text: "" }],
    attachments: [],
    selection: { segmentId: "text-0", offset: 0 },
  };
}

export function insertSlashToken(
  draft: ComposerDraft,
  token: SlashCommandToken | SkillToken,
  triggerPos?: number,
): ComposerDraft {
  // Skills/slash-commands are cumulative — preserve existing tokens and only
  // replace the active text segment (where "/query" was typed) with the chip;
  // text typed before the trigger is merged into the chip's tail segment.
  return spliceTokenIntoActiveText(draft, token, triggerPos);
}

export function insertRoleToken(
  draft: ComposerDraft,
  token: AgentRoleToken,
  triggerPos?: number,
): ComposerDraft {
  // Only one role/agent may be active at a time — strip any existing role
  // token before inserting the new one, then splice into the active text.
  const withoutExistingRole: ComposerDraft = {
    ...draft,
    segments: draft.segments.filter((s) => s.kind !== "agent-role"),
  };
  return spliceTokenIntoActiveText(withoutExistingRole, token, triggerPos);
}

/**
 * Replace the active text segment (the one matching `draft.selection.segmentId`)
 * with `[token, tail]`, preserving every other segment.  If no active text
 * segment is found, append `[token, emptyTail]` to the end.
 * When `triggerPos` is provided and > 0, the text BEFORE the trigger survives:
 * the trigger text ("/query" from `triggerPos` to end-of-segment — see
 * `findTrigger`'s `lastIndexOf`) is consumed, and the prefix is kept as the
 * single tail segment's content.  The function NEVER emits two text segments
 * around a token: every text segment renders its own <textarea> stacked on a
 * full flex row, so splitting would produce two input boxes with the chip
 * wedged between them.
 */
function spliceTokenIntoActiveText(
  draft: ComposerDraft,
  token: ComposerSegment,
  triggerPos?: number,
): ComposerDraft {
  const tailId = `${token.id}-tail`;
  const activeIndex = draft.segments.findIndex(
    (s) => s.id === draft.selection.segmentId && s.kind === "text",
  );
  if (activeIndex === -1) {
    const emptyTail: ComposerSegment = { kind: "text", id: tailId, text: "" };
    return {
      ...draft,
      segments: [...draft.segments, token, emptyTail],
      selection: { segmentId: tailId, offset: 0 },
    };
  }
  const activeSegment = draft.segments[activeIndex];
  const prefix =
    triggerPos !== undefined && triggerPos > 0 && activeSegment.kind === "text"
      ? activeSegment.text.slice(0, triggerPos)
      : "";
  const tail: ComposerSegment = { kind: "text", id: tailId, text: prefix };
  return {
    ...draft,
    segments: [
      ...draft.segments.slice(0, activeIndex),
      token,
      tail,
      ...draft.segments.slice(activeIndex + 1),
    ],
    selection: { segmentId: tailId, offset: prefix.length },
  };
}

export function removePreviousSegment(draft: ComposerDraft): ComposerDraft {
  if (draft.segments.length <= 1) {
    return draft;
  }
  return {
    ...draft,
    segments: draft.segments.slice(1),
  };
}

/**
 * Append `text` to the last text segment of the draft.  When no text segment
 * exists, push a new one.  The existing text keeps its content; a "\n"
 * separator is inserted first when the current text is non-empty and does not
 * already end with a newline.  Selection moves to the end of the appended
 * text.  Attachments are left untouched.
 */
export function appendTextToComposerDraft(
  draft: ComposerDraft,
  text: string,
): ComposerDraft {
  for (let i = draft.segments.length - 1; i >= 0; i--) {
    const segment = draft.segments[i];
    if (segment.kind !== "text") {
      continue;
    }
    const separator =
      segment.text.length > 0 && !segment.text.endsWith("\n") ? "\n" : "";
    const appended = segment.text + separator + text;
    const segments = [...draft.segments];
    segments[i] = { ...segment, text: appended };
    return {
      ...draft,
      segments,
      selection: { segmentId: segment.id, offset: appended.length },
    };
  }
  // No text segment in the draft — append a new one.
  const newSegment: ComposerSegment = {
    kind: "text",
    id: `text-${draft.segments.length}`,
    text,
  };
  return {
    ...draft,
    segments: [...draft.segments, newSegment],
    selection: { segmentId: newSegment.id, offset: text.length },
  };
}

export function addAttachment(
  draft: ComposerDraft,
  stat: AttachmentStat,
): ComposerDraft {
  if (stat.path && draft.attachments.some((a) => a.path === stat.path)) {
    return draft;
  }
  const attachment: Attachment = {
    ...stat,
    id: `att-${crypto.randomUUID()}`,
  };
  return { ...draft, attachments: [...draft.attachments, attachment] };
}

export function removeAttachment(
  draft: ComposerDraft,
  id: string,
): ComposerDraft {
  return {
    ...draft,
    attachments: draft.attachments.filter((a) => a.id !== id),
  };
}

export function serializeComposerForSend(draft: ComposerDraft): {
  text: string;
  images: ImageContent[];
} | null {
  const rolePrelude: string[] = [];
  const textParts: string[] = [];

  for (const segment of draft.segments) {
    if (segment.kind === "text") {
      if (segment.text.length > 0) textParts.push(segment.text);
      continue;
    }
    if (segment.kind === "agent-role") {
      if (segment.tokenType === "role") {
        rolePrelude.push(`Use the ${segment.name} role for this request.`);
      } else {
        rolePrelude.push(
          `Delegate this request to the ${segment.name} agent if appropriate.`,
        );
      }
      continue;
    }
    if (segment.kind === "slash-command" || segment.kind === "skill") {
      textParts.push(`/${segment.commandName}`);
    }
  }

  const userText = [...rolePrelude, textParts.join("")]
    .filter(Boolean)
    .join("\n\n")
    .trim();

  const inlineImages = draft.attachments.filter(
    (a) => a.category === "image-inline",
  );

  if (!userText && draft.attachments.length === 0) {
    return null;
  }

  const lines: string[] = [userText];
  const references = draft.attachments.filter((attachment) => attachment.path);
  if (references.length > 0) {
    lines.push("", "Attachments:");
    for (const ref of references) {
      const label =
        ref.category === "folder"
          ? "folder"
          : ref.category === "image-inline" || ref.category === "image-ref"
            ? "image"
            : "file";
      lines.push(`- ${ref.path} (${label})`);
    }
  }

  const images: ImageContent[] = inlineImages
    .filter(
      (a): a is Attachment & { imageData: string; mime: string } =>
        typeof a.imageData === "string" && typeof a.mime === "string",
    )
    .map((a) => ({
      type: "image",
      data: a.imageData,
      mimeType: a.mime,
    }));

  return {
    text: lines.join("\n").trim() || inlineImages.map((image) => `[${image.basename}]`).join("\n"),
    images,
  };
}

export function validateDraftAgainstSessionControls(
  draft: ComposerDraft,
  sessionControls: SessionControlsState,
): string | null {
  if (
    sessionControls.primaryMode === "plan" &&
    draft.segments.some(
      (segment) =>
        (segment.kind === "slash-command" || segment.kind === "skill") &&
        (segment.commandName === "goal" || segment.commandName === "loop"),
    )
  ) {
    return "Goal and Loop are unavailable while Plan mode is active.";
  }
  return null;
}
