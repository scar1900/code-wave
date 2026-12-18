// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IMAGE_SIZE_LIMIT } from "@shared/contracts/ipc";
import { attachToComposer, collectAttachments } from "./composer-attachments";
import { createInitialComposerDraft, removeAttachment, serializeComposerForSend } from "./composer-state";
import { useChatStore } from "./chat-store";

const t = (key: string) => key;
const image = (text: string) => new File([text], "image.png", { type: "image/png" });

describe("composer clipboard", () => {
  beforeEach(() => {
    useChatStore.setState({ activeSessionHandle: "a", sessionTransitionFromHandle: null, composerDraft: createInitialComposerDraft() });
    useChatStore.getState().setComposerCatalogError(null);
  });

  it("prefers Finder selections over previews, deduplicates paths and avoids clipboard access for drops", () => {
    const file = new File([], "a.txt");
    const folder = new File([], "folder");
    const data = { files: [file, folder, file, image("preview")] } as unknown as DataTransfer;
    const api = { getPathForFile: (item: File) => item.type ? "" : `/tmp/${item.name}`, getPastedFilePaths: vi.fn(() => ["/tmp/a.txt"]) };
    const expected = { paths: ["/tmp/a.txt", "/tmp/folder"], files: [] };
    expect(collectAttachments(data, false, api)).toEqual(expected);
    expect(api.getPastedFilePaths).not.toHaveBeenCalled();
    expect(collectAttachments(data, true, api)).toEqual(expected);
  });

  it("reports a missing folder while keeping the readable part of a Finder selection", async () => {
    const api = { getPathForFile: (item: File) => item.name === "a.txt" ? "/tmp/a.txt" : "", getPastedFilePaths: () => [] };
    const data = { files: [new File([], "a.txt"), new File([], "unresolved")] } as unknown as DataTransfer;
    const selection = collectAttachments(data, true, api)!;
    expect(selection.paths).toEqual(["/tmp/a.txt"]);
    expect(selection.files.map((file) => file.name)).toEqual(["unresolved"]);
  });

  it("retains both screenshots, typed text and only the images not removed", async () => {
    const pending = attachToComposer({ paths: [], files: [image("a"), image("b")] }, t);
    const store = useChatStore.getState();
    store.setComposerDraft({ ...store.composerDraft, segments: [{ kind: "text", id: "text-0", text: "look" }] });
    await pending;
    const draft = useChatStore.getState().composerDraft;
    expect(draft.attachments).toHaveLength(2);
    expect(serializeComposerForSend(removeAttachment(draft, draft.attachments[0].id))).toEqual({
      text: "look", images: [{ type: "image", mimeType: "image/png", data: "Yg==" }],
    });
  });

  it("reports path, size and format failures without losing valid images", async () => {
    await attachToComposer({ paths: [], files: [new File([], "dir"), new File([], "a.bmp", { type: "image/bmp" }),
      new File([new Uint8Array(IMAGE_SIZE_LIMIT + 1)], "big.png", { type: "image/png" }), image("ok")] }, t);
    const { composerCatalog, composerDraft } = useChatStore.getState();
    expect(composerDraft.attachments).toHaveLength(1);
    expect(composerCatalog.error).toContain("attachmentPathError");
    expect(composerCatalog.error).toContain("attachmentFormatError");
    expect(composerCatalog.error).toContain("attachmentTooLarge");
  });
});
