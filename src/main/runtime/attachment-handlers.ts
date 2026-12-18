import { clipboard, dialog, type BrowserWindow } from "electron";
import { stat as fsStat, readFile } from "node:fs/promises";
import { basename, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { IMAGE_SIZE_LIMIT } from "@shared/contracts/ipc";
import type {
  AttachmentCategory,
  AttachmentStat,
  PickAttachmentsInput,
  PickAttachmentsResult,
  StatAttachmentsInput,
  StatAttachmentsResult,
} from "@shared/contracts/ipc";

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

const NON_INLINE_IMAGE_EXTS = new Set([
  ".bmp",
  ".svg",
  ".tiff",
  ".tif",
  ".ico",
  ".raw",
  ".heic",
  ".heif",
]);

// Accept only the native file-URL flavor, never copied text or HTML links.
export function parsePastedFileUrls(value: string): string[] {
  const paths = new Set<string>();
  for (const url of value.split(/[\r\n\0]+/)) {
    if (!/^file:\/\//i.test(url)) continue;
    try {
      const path = normalize(fileURLToPath(url));
      paths.add(path.length > 1 ? path.replace(/\/$/, "") : path);
    } catch {
      // Ignore malformed or non-local URLs without losing the remaining files.
    }
  }
  return [...paths];
}

// Electron's main-process Clipboard exposes the native pasteboard synchronously.
export async function readPastedFilePaths(
  source: Pick<typeof clipboard, "readBuffer">,
): Promise<string[]> {
  try {
    return parsePastedFileUrls(source.readBuffer("public.file-url").toString("utf8"));
  } catch {
    // Missing native format must not break default text paste.
    return [];
  }
}

export function classifyEntry(input: {
  isDirectory: boolean;
  size: number;
  ext: string;
}): { category: AttachmentCategory; mime?: string } {
  if (input.isDirectory) return { category: "folder" };
  const ext = input.ext.toLowerCase();
  if (NON_INLINE_IMAGE_EXTS.has(ext)) return { category: "image-ref" };
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime) return { category: "file" };
  if (input.size > IMAGE_SIZE_LIMIT) return { category: "image-ref", mime };
  return { category: "image-inline", mime };
}

export async function pickAttachments(
  win: BrowserWindow,
  input: PickAttachmentsInput,
): Promise<PickAttachmentsResult> {
  const properties: ("openFile" | "multiSelections" | "openDirectory")[] = [
    "openFile",
  ];
  if (input.multiple) properties.push("multiSelections");
  if (input.includeDirs) properties.push("openDirectory");

  try {
    const result = await dialog.showOpenDialog(win, { properties });
    if (result.canceled) return { ok: true, paths: [] };
    return { ok: true, paths: result.filePaths };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

async function classifyPath(absPath: string): Promise<AttachmentStat> {
  const s = await fsStat(absPath);
  if (!s.isFile() && !s.isDirectory()) throw new Error("Unsupported file type");
  const ext = extname(absPath);
  const { category, mime } = classifyEntry({
    isDirectory: s.isDirectory(),
    size: s.size,
    ext,
  });

  if (category === "image-inline") {
    const buf = await readFile(absPath);
    return {
      path: absPath,
      basename: basename(absPath),
      category,
      mime,
      sizeBytes: s.size,
      imageData: buf.toString("base64"),
    };
  }

  return {
    path: absPath,
    basename: basename(absPath),
    category,
    sizeBytes: s.size,
  };
}

export async function statAttachments(
  input: StatAttachmentsInput,
): Promise<StatAttachmentsResult> {
  try {
    const paths = [...new Set(input.paths)];
    const results = await Promise.allSettled(paths.map(classifyPath));
    const stats: AttachmentStat[] = [];
    const failedPaths: string[] = [];
    results.forEach((result, index) => {
      if (result.status === "fulfilled") stats.push(result.value);
      else failedPaths.push(paths[index]);
    });
    if (!stats.length && failedPaths.length) return { ok: false, reason: failedPaths.join(", ") };
    return failedPaths.length ? { ok: true, stats, failedPaths } : { ok: true, stats };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
