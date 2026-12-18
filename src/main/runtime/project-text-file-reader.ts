import type { Stats } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { ReadProjectTextFileInput, ReadProjectTextFileResult } from "@shared/contracts/ipc";
import { resolveProjectFilePath } from "./project-file-path";

export const MAX_PROJECT_TEXT_FILE_BYTES = 1_048_576;

export class ProjectTextFileReader {
  async read(input: ReadProjectTextFileInput): Promise<ReadProjectTextFileResult> {
    const { filePath } = input;

    const resolved = await resolveProjectFilePath(input.projectPath, input.filePath);
    if (!resolved.ok) {
      return resolved;
    }
    const realTarget = resolved.absolutePath;

    // Check size
    let fileStat: Stats;
    try {
      fileStat = await stat(realTarget);
    } catch {
      return { ok: false, reason: "missing-file", detail: `Cannot stat: ${filePath}` };
    }

    if (fileStat.size > MAX_PROJECT_TEXT_FILE_BYTES) {
      return { ok: false, reason: "oversized", detail: `File exceeds ${MAX_PROJECT_TEXT_FILE_BYTES} bytes` };
    }

    // Read and validate
    let buffer: Buffer;
    try {
      buffer = await readFile(realTarget);
    } catch (err) {
      return { ok: false, reason: "permission-or-read-failure", detail: String(err) };
    }

    // Check for binary (NUL bytes)
    if (buffer.includes(0)) {
      return { ok: false, reason: "binary", detail: "File contains binary data" };
    }

    // Decode as UTF-8
    try {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const content = decoder.decode(buffer);
      return { ok: true, content };
    } catch {
      return { ok: false, reason: "unsupported-encoding", detail: "File is not valid UTF-8" };
    }
  }
}
