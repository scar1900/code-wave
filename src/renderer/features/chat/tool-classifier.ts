import type {
  ContextReadTimelineItem,
  FileChangeOperation,
  FileChangeTimelineItem,
  SubagentTimelineItem,
  ToolCallTimelineItem,
} from "./conversation-timeline";

type ClassifiedItem =
  | Omit<ToolCallTimelineItem, "id" | "toolCallId" | "isError" | "errorDetail">
  | Omit<ContextReadTimelineItem, "id" | "toolCallId" | "isError" | "errorDetail">
  | Omit<FileChangeTimelineItem, "id" | "toolCallId" | "isError" | "errorDetail" | "completed" | "restored"> & { completed?: boolean; restored?: boolean }
  | Omit<SubagentTimelineItem, "id" | "toolCallId" | "status" | "preview" | "previewKind" | "lastUpdatedAt" | "timeline">;

/** Extract subagent display name from tool args. */
export function extractSubagentName(args: Record<string, unknown>): string {
  return typeof args.subagent_type === "string" ? args.subagent_type
    : typeof args.agent_type === "string" ? args.agent_type
    : typeof args.agent === "string" ? args.agent
    : typeof args.name === "string" ? args.name
    : "subagent";
}
/** Extract subagent task summary from tool args. */
export function extractSubagentTaskName(args: Record<string, unknown>): string {
  if (typeof args.assignment === "string" && args.assignment) return truncateTask(args.assignment);
  if (typeof args.description === "string" && args.description) return truncateTask(args.description);
  if (typeof args.prompt === "string" && args.prompt) return truncateTask(args.prompt);
  if (typeof args.context === "string" && args.context) return truncateTask(args.context);
  return "";
}

function truncateTask(text: string): string {
  return text.slice(0, 80) + (text.length > 80 ? "…" : "");
}

export function classifyToolExecution(
  toolName: string,
  args: unknown,
  intent: string | undefined,
): ClassifiedItem {
  if (toolName === "task") {
    const obj = (args && typeof args === "object" && !Array.isArray(args))
      ? (args as Record<string, unknown>)
      : {};
    return {
      kind: "subagent",
      subagentName: extractSubagentName(obj),
      taskName: extractSubagentTaskName(obj),
      description:
        typeof obj.description === "string" ? obj.description
        : typeof obj.prompt === "string" ? obj.prompt.slice(0, 80) : "",
    };
  }

  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return {
      kind: "tool-call",
      toolName,
      summary: summarizeToolCall(toolName, args),
      intent,
    };
  }
  const obj = args as Record<string, unknown>;

  const readPath = resolveReadPath(obj);
  if (toolName === "read" && readPath) {
    const parsed = parseReadTarget(readPath);
    return {
      kind: "context-read",
      toolName: "read",
      filePath: parsed.filePath,
      lineRange: parsed.lineRange ?? formatReadRange(obj.offset, obj.limit),
      intent,
    };
  }

  if (toolName === "glob" && typeof obj.pattern === "string") {
    return {
      kind: "context-read",
      toolName: "glob",
      filePath: obj.pattern,
      lineRange: "匹配项",
      intent,
    };
  }

  if (toolName === "grep" && typeof obj.pattern === "string") {
    return {
      kind: "context-read",
      toolName: "grep",
      filePath: obj.pattern,
      lineRange: "匹配项",
      intent,
    };
  }

  if (toolName === "edit") {
    // Legacy shape from older SDKs: { filePath, oldString, newString }
    if (
      typeof obj.filePath === "string" &&
      typeof obj.oldString === "string" &&
      typeof obj.newString === "string"
    ) {
      return {
        kind: "file-change",
        toolName: "edit",
        operation: "modified",
        filePath: obj.filePath,
        before: obj.oldString,
        after: obj.newString,
        completed: false,
        restored: false,
      };
    }

    const editPath =
      typeof obj.filePath === "string"
        ? obj.filePath
        : typeof obj.path === "string"
          ? obj.path
          : undefined;

    // Replace mode: { path, edits: [{ old_text, new_text }] }
    // Patch mode:  { path, edits: [{ op?, diff? }] }
    if (editPath && Array.isArray(obj.edits) && obj.edits.length > 0) {
      const first = obj.edits[0] as Record<string, unknown> | undefined;
      if (first) {
        if (typeof first.old_text === "string" && typeof first.new_text === "string") {
          return {
            kind: "file-change",
            toolName: "edit",
            operation: "modified",
            filePath: editPath,
            before: first.old_text,
            after: first.new_text,
            completed: false,
            restored: false,
          };
        }
        // Patch mode — no before/after in args; result details fill them in later
        if (typeof first.op === "string" || typeof first.diff === "string") {
          // op drives the A/M/D semantic: create => added, delete => deleted,
          // anything else (update, unknown, missing) stays modified.
          const patchOp: FileChangeOperation =
            first.op === "create" ? "added"
            : first.op === "delete" ? "deleted"
            : "modified";
          return {
            kind: "file-change",
            toolName: "edit",
            operation: patchOp,
            filePath: editPath,
            after: "",
            completed: false,
            restored: false,
          };
        }
      }
    }

    // Hashline / apply_patch: { input } — try to infer path from hashline header
    if (typeof obj.input === "string") {
      const headerMatch = obj.input.match(/^\[([^#\]]+)#[^\]]+\]/m);
      return {
        kind: "file-change",
        toolName: "edit",
        operation: "modified",
        filePath: headerMatch ? headerMatch[1] : "(edit)",
        after: "",
        completed: false,
        restored: false,
      };
    }
  }

  // Write tool: SDK uses `path`, legacy shape may use `filePath`
  const writePath =
    typeof obj.filePath === "string"
      ? obj.filePath
      : typeof obj.path === "string"
        ? obj.path
        : undefined;
  if (toolName === "write" && writePath !== undefined && typeof obj.content === "string") {
    return {
      kind: "file-change",
      toolName: "write",
      operation: "added",
      filePath: writePath,
      after: obj.content,
      completed: false,
      restored: false,
    };
  }

  // Fallback: edit/write must always become file-change so they are not transiently hidden.
  if (toolName === "edit") {
    const fallbackPath =
      typeof obj.filePath === "string"
        ? obj.filePath
        : typeof obj.path === "string"
          ? obj.path
          : "(edit)";
    return {
      kind: "file-change",
      toolName: "edit",
      operation: "modified",
      filePath: fallbackPath,
      before: typeof obj.oldString === "string" ? obj.oldString : "",
      after: typeof obj.newString === "string" ? obj.newString : "",
      completed: false,
      restored: false,
    };
  }

  if (toolName === "write") {
    const fallbackPath =
      typeof obj.filePath === "string"
        ? obj.filePath
        : typeof obj.path === "string"
          ? obj.path
          : "(write)";
    return {
      kind: "file-change",
      toolName: "write",
      operation: "added",
      filePath: fallbackPath,
      after: typeof obj.content === "string" ? obj.content : "",
      completed: false,
      restored: false,
    };
  }

  // Delete tool: path comes from `path` (SDK) or `filePath` (legacy). Never guess
  // when neither is a string — fall back to the "(delete)" placeholder.
  if (toolName === "delete") {
    const deletePath =
      typeof obj.path === "string"
        ? obj.path
        : typeof obj.filePath === "string"
          ? obj.filePath
          : undefined;
    return {
      kind: "file-change",
      toolName: "delete",
      operation: "deleted",
      filePath: deletePath ?? "(delete)",
      after: "",
      completed: false,
      restored: false,
    };
  }
  return {
    kind: "tool-call",
    toolName,
    summary: summarizeToolCall(toolName, args),
    intent,
    args: obj,
  };
}

export function summarizeToolCall(toolName: string, args: unknown): string {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return toolName;
  }
  const obj = args as Record<string, unknown>;

  if (toolName === "bash" && typeof obj.command === "string") {
    return obj.command.slice(0, 80);
  }
  if (toolName === "skill") {
    if (typeof obj.path === "string") return `skill: ${obj.path}`;
    if (typeof obj.name === "string") return `skill: ${obj.name}`;
    return "skill";
  }
  if (toolName.startsWith("mcp__")) {
    const mcpName = toolName.replace(/^mcp__/, "");
    const argPreview = summarizeGenericArgs(obj);
    return argPreview ? `MCP ${mcpName}: ${argPreview}` : `MCP ${mcpName}`;
  }
  if (toolName === "notifications") {
    const message = typeof obj.message === "string" ? obj.message : "";
    return message ? `通知：${message}` : "通知";
  }
  const argPreview = summarizeGenericArgs(obj);
  if (argPreview) {
    return argPreview;
  }
  return toolName;
}

function formatReadRange(offset: unknown, limit: unknown): string {
  if (typeof offset !== "number" || typeof limit !== "number") {
    return "全文";
  }
  const start = Math.max(1, offset);
  const end = start + limit - 1;
  return `${start}-${end}`;
}

function resolveReadPath(args: Record<string, unknown>): string | null {
  if (typeof args.filePath === "string") return args.filePath;
  if (typeof args.path === "string") return args.path;
  return null;
}

function parseReadTarget(path: string): { filePath: string; lineRange: string | null } {
  const lastColon = path.lastIndexOf(":");
  if (lastColon <= 0) {
    return { filePath: path, lineRange: null };
  }

  const selector = path.slice(lastColon + 1);
  if (!looksLikeReadSelector(selector)) {
    return { filePath: path, lineRange: null };
  }

  const filePath = path.slice(0, lastColon);
  return {
    filePath,
    lineRange: formatReadSelector(selector),
  };
}

function looksLikeReadSelector(selector: string): boolean {
  return /^[0-9raw,+:-]+$/i.test(selector);
}

function formatReadSelector(selector: string): string {
  const normalized = selector.replace(/(^raw:|:raw$)/i, "");
  if (normalized.includes(",")) {
    return normalized;
  }

  const openEnded = normalized.match(/^(\d+)-$/);
  if (openEnded) {
    return normalized;
  }

  const range = normalized.match(/^(\d+)-(\d+)$/);
  if (range) {
    return normalized;
  }

  const plus = normalized.match(/^(\d+)\+(\d+)$/);
  if (plus) {
    const start = Number(plus[1]);
    const count = Number(plus[2]);
    return `${start}-${start + count}`;
  }

  const single = normalized.match(/^(\d+)$/);
  if (single) {
    return single[1];
  }

  return selector;
}

function summarizeGenericArgs(obj: Record<string, unknown>): string | null {
  const keys = ["path", "name", "pattern", "query", "url", "filePath", "input"];
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }

  const compactEntries = Object.entries(obj)
    .filter(([, value]) =>
      typeof value === "string" || typeof value === "number" || typeof value === "boolean",
    )
    .slice(0, 3)
    .map(([key, value]) => `${key}=${String(value)}`);

  return compactEntries.length > 0 ? compactEntries.join(" ") : null;
}

export function langFromPath(filePath: string): string | null {
  const ext = filePath.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "ts":
    case "tsx":
    case "mts":
    case "cts":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "json":
      return "json";
    case "md":
      return "plaintext";
    case "bash":
    case "sh":
      return "bash";
    case "css":
      return "css";
    case "html":
      return "xml";
    default:
      return null;
  }
}
