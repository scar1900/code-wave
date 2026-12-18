import { IMAGE_SIZE_LIMIT, type AttachmentStat, type CodeWaveApi } from "@shared/contracts/ipc";
import type { useT } from "@renderer/i18n/useT";
import { useChatStore } from "./chat-store";
import { addAttachment, type ComposerDraft } from "./composer-state";

type Translate = ReturnType<typeof useT>;
export type AttachmentSource = { paths: string[]; files: File[] };

// FileList and DataTransferItem are only readable during the paste/drop event.
export function collectAttachments(
  data: DataTransfer,
  paste: boolean,
  api: Pick<CodeWaveApi, "getPathForFile" | "getPastedFilePaths">,
): AttachmentSource | null {
  const files = Array.from(data.files);
  if (!files.length) {
    for (const item of Array.from(data.items ?? [])) {
      const file = item.kind === "file" && item.getAsFile();
      if (file) files.push(file);
    }
  }
  const paths = new Set<string>();
  const memory: File[] = [];
  for (const file of files) {
    let path = "";
    try { path = api.getPathForFile(file); } catch { /* A virtual file has no path. */ }
    if (path) paths.add(path);
    else memory.push(file);
  }
  if (paste && (!paths.size || memory.length)) {
    for (const path of api.getPastedFilePaths()) paths.add(path);
  }
  // Skip Finder previews, but report missing paths in a mixed selection.
  if (paths.size) {
    const names = new Set([...paths].map((path) => path.split("/").pop()));
    const unresolved = memory.filter((file) => !file.type.startsWith("image/") && !names.has(file.name));
    return { paths: [...paths], files: unresolved };
  }
  return memory.length ? { paths: [], files: memory } : null;
}

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result).split(",")[1];
      if (data) resolve(data);
      else reject(new Error("Empty image"));
    };
    reader.onerror = reader.onabort = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function readAttachments(source: AttachmentSource, t: Translate) {
  const stats: AttachmentStat[] = [];
  const errors: string[] = [];
  if (source.paths.length) {
    const result = await window.codeWave.statAttachments({ paths: source.paths });
    if (result.ok) stats.push(...result.stats);
    const failed = result.ok ? result.failedPaths : source.paths;
    if (failed?.length) errors.push(t("chat.composer.attachmentReadError", { name: failed.join(", ") }));
  }
  for (const file of source.files) {
    const name = file.name || t("chat.composer.pastedImage");
    if (!file.type.startsWith("image/")) {
      errors.push(t("chat.composer.attachmentPathError", { name }));
    } else if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
      errors.push(t("chat.composer.attachmentFormatError", { name }));
    } else if (file.size > IMAGE_SIZE_LIMIT) {
      errors.push(t("chat.composer.attachmentTooLarge", { name }));
    } else {
      try {
        const time = new Date().toTimeString().slice(0, 8).replaceAll(":", "");
        stats.push({
          path: null,
          basename: `${t("chat.composer.pastedImage")}-${time}.${file.type.slice(6)}`,
          category: "image-inline", sizeBytes: file.size, mime: file.type,
          imageData: await readImage(file),
        });
      } catch {
        errors.push(t("chat.composer.attachmentReadError", { name }));
      }
    }
  }
  return { stats, errors };
}

export async function attachToComposer(source: AttachmentSource, t: Translate) {
  const { activeSessionHandle: handle, composerDraft, setComposerDraft } = useChatStore.getState();
  const id = crypto.randomUUID();
  setComposerDraft({
    ...composerDraft,
    pendingAttachmentReads: [...(composerDraft.pendingAttachmentReads ?? []), id],
  });
  const { stats, errors } = await readAttachments(source, t).catch(() => ({
    stats: [], errors: [t("chat.composer.attachmentReadError", { name: source.paths.join(", ") })],
  }));

  // The active draft lives at the top level; switching stores it in sessionsById.
  // A cleared/replaced draft no longer carries this read's id.
  useChatStore.setState((state) => {
    const active = state.activeSessionHandle === handle && !state.sessionTransitionFromHandle;
    const session = handle ? state.sessionsById[handle] : undefined;
    const current = active ? state.composerDraft : session?.composerDraft;
    if (!current?.pendingAttachmentReads?.includes(id)) return state;
    const draft: ComposerDraft = {
      ...current,
      pendingAttachmentReads: current.pendingAttachmentReads.filter((key) => key !== id),
    };
    const updated = stats.reduce(addAttachment, draft);
    if (active) return {
      composerDraft: updated,
      ...(errors.length && { composerCatalog: { ...state.composerCatalog, error: errors.join("\n") } }),
    };
    if (!handle || !session) return state;
    return { sessionsById: {
      ...state.sessionsById, [handle]: { ...session, composerDraft: updated },
    } };
  });
}
