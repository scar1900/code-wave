import type {
  FileChangeTimelineItem,
  SubagentTimelineItem,
  TimelineItem,
} from "./conversation-timeline";

export type FileChangeCategory = "document" | "code" | "other";

export type FileChangeSummaryGroup = {
  category: FileChangeCategory;
  added: FileChangeTimelineItem[];
  modified: FileChangeTimelineItem[];
  deleted: FileChangeTimelineItem[];
};

const DOCUMENT_EXTENSIONS: Record<string, true> = {
  md: true,
  mdx: true,
  markdown: true,
  txt: true,
  pdf: true,
  doc: true,
  docx: true,
  rtf: true,
};

const CODE_EXTENSIONS: Record<string, true> = {
  ts: true,
  tsx: true,
  js: true,
  jsx: true,
  json: true,
  css: true,
  scss: true,
  html: true,
  py: true,
  rb: true,
  go: true,
  rs: true,
  java: true,
  swift: true,
  kt: true,
  sh: true,
  yaml: true,
  yml: true,
};

/** Extensionless basenames that classify as code (matched case-insensitively). */
const EXTENSIONLESS_CODE_BASENAMES: Record<string, true> = {
  makefile: true,
  dockerfile: true,
};

const CATEGORY_ORDER: FileChangeCategory[] = ["document", "code", "other"];

const OPERATION_ORDER = ["added", "modified", "deleted"] as const;

function classifyFile(filePath: string): FileChangeCategory {
  const lastSeparator = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const basename = filePath.slice(lastSeparator + 1);
  const dotIndex = basename.lastIndexOf(".");
  if (dotIndex > 0) {
    const extension = basename.slice(dotIndex + 1).toLowerCase();
    if (DOCUMENT_EXTENSIONS[extension]) return "document";
    if (CODE_EXTENSIONS[extension]) return "code";
    return "other";
  }
  // No extension: match the basename itself (Makefile / Dockerfile), never a
  // trailing-dot rule.
  if (EXTENSIONLESS_CODE_BASENAMES[basename.toLowerCase()]) return "code";
  return "other";
}

/** Keep the LAST occurrence per file path, preserving first-seen order. */
function dedupeByFilePath(items: FileChangeTimelineItem[]): FileChangeTimelineItem[] {
  const lastByPath = new Map<string, FileChangeTimelineItem>();
  for (const item of items) {
    lastByPath.set(item.filePath, item);
  }
  const seen = new Set<string>();
  const result: FileChangeTimelineItem[] = [];
  for (const item of items) {
    if (seen.has(item.filePath)) continue;
    seen.add(item.filePath);
    const last = lastByPath.get(item.filePath);
    if (last) result.push(last);
  }
  return result;
}

/**
 * Groups eligible file-change records by category (document, code, other)
 * with fixed added → modified → deleted ordering inside each group.
 * Running, errored, restored, placeholder, and empty-path records are
 * excluded.
 */
export function summarizeFileChangeItems(
  items: FileChangeTimelineItem[],
): FileChangeSummaryGroup[] {
  const byCategory = new Map<
    FileChangeCategory,
    Map<FileChangeTimelineItem["operation"], FileChangeTimelineItem[]>
  >();

  for (const item of items) {
    if (!item.completed || item.isError || item.restored) continue;
    if (item.filePath.trim() === "") continue;
    if (item.filePath === "(edit)" || item.filePath === "(write)" || item.filePath === "(delete)") {
      continue;
    }
    const category = classifyFile(item.filePath);
    let byOperation = byCategory.get(category);
    if (!byOperation) {
      byOperation = new Map();
      byCategory.set(category, byOperation);
    }
    let bucket = byOperation.get(item.operation);
    if (!bucket) {
      bucket = [];
      byOperation.set(item.operation, bucket);
    }
    bucket.push(item);
  }

  const groups: FileChangeSummaryGroup[] = [];
  for (const category of CATEGORY_ORDER) {
    const byOperation = byCategory.get(category);
    if (!byOperation) continue;
    const group: FileChangeSummaryGroup = { category, added: [], modified: [], deleted: [] };
    for (const operation of OPERATION_ORDER) {
      const bucket = byOperation.get(operation);
      if (bucket) group[operation] = dedupeByFilePath(bucket);
    }
    if (group.added.length === 0 && group.modified.length === 0 && group.deleted.length === 0) {
      continue;
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Summarizes the file changes of the current turn — the items after the LAST
 * user message. Kept for callers that only care about the trailing turn.
 */
export function summarizeFileChanges(timeline: TimelineItem[]): FileChangeSummaryGroup[] {
  let lastUserIndex = -1;
  for (let index = 0; index < timeline.length; index++) {
    const item = timeline[index];
    if (item.kind === "message" && item.role === "user") {
      lastUserIndex = index;
    }
  }
  // No user message: nothing can be attributed to a turn. This also avoids
  // replaying restored history as this turn's work.
  if (lastUserIndex === -1) return [];

  const items: FileChangeTimelineItem[] = [];
  for (let index = lastUserIndex + 1; index < timeline.length; index++) {
    const item = timeline[index];
    if (item.kind === "file-change") items.push(item);
  }
  return summarizeFileChangeItems(items);
}

const SUBAGENT_CHANGED_FILES_OPEN = "<code-wave-changed-files>";
const SUBAGENT_CHANGED_FILES_CLOSE = "</code-wave-changed-files>";

/**
 * Parses the machine-readable changed-files block a subagent appends to its
 * final result, yielding one `modified` file-change record per reported path.
 * Strict by design: any malformed, unsafe, or prose-looking line rejects the
 * whole block, so file paths are never guessed from free text.
 */
export function extractSubagentReportedFileChanges(
  item: SubagentTimelineItem,
): FileChangeTimelineItem[] {
  if (item.status !== "completed" || typeof item.result !== "string") return [];

  const result = item.result;
  const openIndex = result.indexOf(SUBAGENT_CHANGED_FILES_OPEN);
  if (openIndex === -1) return [];
  const contentStart = openIndex + SUBAGENT_CHANGED_FILES_OPEN.length;
  const closeIndex = result.indexOf(SUBAGENT_CHANGED_FILES_CLOSE, contentStart);
  if (closeIndex === -1) return [];
  // Reject nested/duplicate blocks: another opening tag between the tags, or
  // another closing tag anywhere after the first close.
  const between = result.slice(contentStart, closeIndex);
  if (between.includes(SUBAGENT_CHANGED_FILES_OPEN)) return [];
  if (result.slice(closeIndex + SUBAGENT_CHANGED_FILES_CLOSE.length).includes(SUBAGENT_CHANGED_FILES_CLOSE)) {
    return [];
  }

  let content = between;
  // A non-string result the reducer JSON.stringify'd escapes real newlines
  // into literal `\n` sequences. No real newline therefore means the block is
  // JSON-escaped: parse it back before splitting.
  if (!/[\n\r]/.test(content)) {
    try {
      const parsed: unknown = JSON.parse(`"${content}"`);
      if (typeof parsed === "string") content = parsed;
    } catch {
      // Not JSON-escaped after all; keep the raw content.
    }
  }

  const paths: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    const normalized = line.replace(/\\/g, "/");
    if (!isSafeRelativePath(normalized)) return [];
    if (!seen.has(normalized)) {
      seen.add(normalized);
      paths.push(normalized);
    }
  }

  return paths.map((filePath, index) => ({
    kind: "file-change",
    id: `subagent-report:${item.id}:${index}`,
    toolCallId: item.toolCallId,
    toolName: "edit",
    filePath,
    operation: "modified",
    after: "",
    isError: false,
    completed: true,
    restored: false,
  }));
}

/**
 * A normalized path must stay inside the workspace: relative (no leading
 * `/`), no NUL bytes, no empty/`.`/`..` segments, and no whitespace — spaces
 * indicate bullet/prose lines, which are never paths.
 */
function isSafeRelativePath(filePath: string): boolean {
  if (filePath.startsWith("/")) return false;
  if (filePath.includes("\0")) return false;
  if (/\s/.test(filePath)) return false;
  for (const segment of filePath.split("/")) {
    if (segment === "" || segment === "." || segment === "..") return false;
  }
  return true;
}
