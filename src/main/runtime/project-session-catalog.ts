import { access, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type {
  RuntimeEvent,
  RuntimeEventEnvelope,
  SessionListItem,
  SessionTitleSource,
  SessionTranscriptMessage,
  SkillGateDenyCode,
  SkillGateOrigin,
  SkillGatePhase,
  TurnEndReason,
} from "@shared/contracts/ipc";
import { createEmptySessionModelOverrides } from "@shared/types/provider";

// Vendored from @oh-my-pi/pi-utils (getSessionsDir, resolveEquivalentPath) and
// @oh-my-pi/pi-coding-agent (computeDefaultSessionDir). The SDK ships as
// TypeScript source and Node cannot strip types from node_modules, so we
// reimplement the directory-name encoding here. Handles the common case
// (~/.omp/agent/sessions + PI_CONFIG_DIR override); skips Linux XDG and
// profile redirection — users on those configs won't see sessions in the
// rail until the sidecar fires session-opened.
//
// SDK 17.2.9 reverted the 17.2.5-17.2.8 hashed encoding (now
// `${scope}-${readable}-${sha256}`, e.g. `home-code-wave-<hash>`) back to the
// legacy path-based names (e.g. `-Developer-code-wave`). The SDK lazily
// migrates hashed dirs into the legacy location on first session open
// (migrateHashedSessionDir, a file-level merge that preserves collisions on
// both sides), but this catalog is read-only and never triggers that
// migration, so hashed names remain valid fallback probes.
function resolveEquivalentPath(inputPath: string): string {
  const resolvedPath = resolve(inputPath);
  try {
    return realpathSync(resolvedPath);
  } catch {
    return resolvedPath;
  }
}

function encodeLegacyAbsoluteSessionDirName(cwd: string): string {
  const resolvedCwd = resolve(cwd);
  return `--${resolvedCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

function encodeRelativeSessionDirName(prefix: string, rel: string): string {
  const encoded = rel.replace(/[/\\:]/g, "-");
  return encoded ? (prefix.endsWith("-") ? `${prefix}${encoded}` : `${prefix}-${encoded}`) : prefix;
}

function getHashedSessionDirName(cwd: string): string {
  const resolvedCwd = resolve(cwd);
  const canonicalCwd = resolveEquivalentPath(resolvedCwd);
  const home = homedir();
  const canonicalHome = resolveEquivalentPath(home);
  const tempRoot = tmpdir();
  const canonicalTempRoot = resolveEquivalentPath(tempRoot);
  const homeRelative = relative(canonicalHome, canonicalCwd);
  const tempRelative = relative(canonicalTempRoot, canonicalCwd);

  let scope: "home" | "tmp" | "abs";
  if (homeRelative === "" || (!homeRelative.startsWith("..") && !isAbsolute(homeRelative))) {
    scope = "home";
  } else if (tempRelative === "" || (!tempRelative.startsWith("..") && !isAbsolute(tempRelative))) {
    scope = "tmp";
  } else {
    scope = "abs";
  }

  const normalized = canonicalCwd.replaceAll("\\", "/");
  const readable = basename(canonicalCwd)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-80);
  const digest = createHash("sha256").update(normalized, "utf8").digest("hex");
  return `${scope}-${readable || "project"}-${digest}`;
}

function getDefaultSessionDirName(cwd: string): string {
  const resolvedCwd = resolve(cwd);
  const canonicalCwd = resolveEquivalentPath(resolvedCwd);
  const home = homedir();
  const canonicalHome = resolveEquivalentPath(home);
  const tempRoot = tmpdir();
  const canonicalTempRoot = resolveEquivalentPath(tempRoot);
  const homeRelative = relative(canonicalHome, canonicalCwd);
  const tempRelative = relative(canonicalTempRoot, canonicalCwd);

  if (homeRelative === "" || (!homeRelative.startsWith("..") && !isAbsolute(homeRelative))) {
    return encodeRelativeSessionDirName("-", homeRelative);
  }
  if (tempRelative === "" || (!tempRelative.startsWith("..") && !isAbsolute(tempRelative))) {
    return encodeRelativeSessionDirName("-tmp", tempRelative);
  }
  return encodeLegacyAbsoluteSessionDirName(canonicalCwd);
}

export function getLegacySessionDirNames(cwd: string): string[] {
  const resolvedCwd = resolve(cwd);
  const canonicalCwd = resolveEquivalentPath(resolvedCwd);
  const home = homedir();
  const canonicalHome = resolveEquivalentPath(home);
  const tempRoot = tmpdir();
  const canonicalTempRoot = resolveEquivalentPath(tempRoot);
  const homeRelative = relative(canonicalHome, canonicalCwd);
  const tempRelative = relative(canonicalTempRoot, canonicalCwd);
  const names: string[] = [getHashedSessionDirName(cwd)];
  if (homeRelative === "" || (!homeRelative.startsWith("..") && !isAbsolute(homeRelative))) {
    names.push(encodeRelativeSessionDirName("-", homeRelative));
  } else if (
    tempRelative === "" ||
    (!tempRelative.startsWith("..") && !isAbsolute(tempRelative))
  ) {
    names.push(encodeRelativeSessionDirName("-tmp", tempRelative));
  }
  names.push(encodeLegacyAbsoluteSessionDirName(canonicalCwd));
  return names;
}

export function getDefaultSessionsRoot(): string {
  const configName = process.env.PI_CONFIG_DIR || ".omp";
  return join(homedir(), configName, "agent", "sessions");
}

export function computeCodeWaveSessionDir(projectPath: string): string {
  return join(getDefaultSessionsRoot(), getDefaultSessionDirName(projectPath));
}

type ProjectSessionCatalogOptions = {
  resolveSessionDir?: (projectPath: string) => string;
};

const MAX_TITLE_LENGTH = 80;
const SESSION_TITLES_FILENAME = "session-titles.json";

interface SessionFileEntry {
  type?: string;
  id?: string;
  timestamp?: string;
  customType?: string;
  content?: unknown;
  details?: unknown;
  data?: unknown;
  message?: {
    role?: string;
    content?: unknown;
    stopReason?: unknown;
    timestamp?: string | number;
    toolCallId?: string;
    toolName?: string;
    details?: Record<string, unknown>;
  };
}

interface SessionContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  arguments?: unknown;
  intent?: string;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

function extractText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (
        block &&
        typeof block === "object" &&
        "text" in block &&
        typeof (block as Record<string, unknown>).text === "string"
      ) {
        parts.push((block as Record<string, string>).text);
      }
    }
    return parts.join("");
  }
  return "";
}

function extractFirstUserText(content: unknown): string | null {
  const text = extractText(content);
  return text.length > 0 ? text : null;
}

export class ProjectSessionCatalog {
  private readonly resolveSessionDir: (projectPath: string) => string;
  private titleWriteQueue: Promise<void> = Promise.resolve();

  constructor(options: ProjectSessionCatalogOptions = {}) {
    this.resolveSessionDir =
      options.resolveSessionDir ?? ((projectPath) => computeCodeWaveSessionDir(projectPath));
  }
  /**
   * 等待所有 pending title 写入完成（或超时）。
   * 用于 runtime dispose 前保证 catalog JSON 无半截写入。
   */
  async drainQueue(timeoutMs = 2000): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(resolve, timeoutMs);
      void this.titleWriteQueue.then(
        () => {
          clearTimeout(timeout);
          resolve();
        },
        (error: unknown) => {
          clearTimeout(timeout);
          reject(error);
        },
      );
    });
  }

  async listProjectSessions(input: {
    projectPath: string;
    currentSessionFile?: string | null;
    sessionDir?: string;
  }): Promise<SessionListItem[]> {
    const sessionDir = input.sessionDir ?? this.resolveSessionDir(input.projectPath);
    const current = input.currentSessionFile ? resolve(input.currentSessionFile) : null;

    let dirToList = sessionDir;
    if (!input.sessionDir) {
      try {
        await access(sessionDir);
      } catch {
        const root = getDefaultSessionsRoot();
        for (const legacyName of getLegacySessionDirNames(input.projectPath)) {
          const legacyDir = join(root, legacyName);
          try {
            await access(legacyDir);
            dirToList = legacyDir;
            break;
          } catch {
            // continue probing
          }
        }
      }
    }

    try {
      const files = await readdir(dirToList);
      const customTitles = await this.readSessionTitles(dirToList);
      const jsonlFiles = files.filter((f) => f.endsWith(".jsonl"));

      const sessions = await Promise.all(
        jsonlFiles.map(async (file) => {
          const filePath = join(dirToList, file);
          return this.scanSessionFile(filePath);
        })
      );

      const validSessions = sessions.filter((s): s is NonNullable<typeof s> => s !== null);
      validSessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());

      return validSessions.map((session) => this.toListItem(session, current, customTitles));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }

  async sessionFileExists(sessionFile: string): Promise<boolean> {
    try {
      await access(sessionFile);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return false;
      }
      throw error;
    }
  }

  async renameSession(input: { sessionFile: string; title: string }): Promise<void> {
    const title = input.title.trim();
    if (!title) {
      throw new Error("Session title cannot be empty");
    }
    const sessionFile = resolve(input.sessionFile);
    if (!(await this.sessionFileExists(sessionFile))) {
      throw new Error("Session not found");
    }
    await this.enqueueTitleWrite(dirname(sessionFile), sessionFile, title);
  }

  async getSessionTitle(sessionFile: string): Promise<string> {
    const resolvedFile = resolve(sessionFile);
    const scanned = await this.scanSessionFile(resolvedFile);
    if (!scanned) {
      throw new Error("Session not found");
    }
    const customTitles = await this.readSessionTitles(dirname(resolvedFile));
    const customTitle = customTitles[resolvedFile];
    return customTitle ?? deriveTitle(scanned).title;
  }

  async readTranscript(sessionFile: string): Promise<SessionTranscriptMessage[]> {
    const content = await readFile(sessionFile, "utf-8");
    const messages: SessionTranscriptMessage[] = [];
    for (const rawLine of content.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      let entry: SessionFileEntry;
      try {
        entry = JSON.parse(line) as SessionFileEntry;
      } catch {
        continue;
      }
      if (entry.type !== "message") continue;
      const role = entry.message?.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = extractText(entry.message?.content);
      if (text.length === 0) continue;
      messages.push({ role, text });
    }
    return messages;
  }

  async readTranscriptEvents(sessionFile: string): Promise<RuntimeEventEnvelope[]> {
    const content = await readFile(sessionFile, "utf-8");
    const envelopes: RuntimeEventEnvelope[] = [];
    const pendingToolUses = new Map<string, { name?: string; input?: unknown }>();
    let sessionHeaderId: string | null = null;
    let turnEntries: SessionFileEntry[] = [];

    // 把缓冲的回合条目按顺序落成事件：回合开头的 user 消息合并为一条
    // user-message，thinking 只按计时条目里的区间补 start/end，回合末尾补
    // 带 turnEnd 的 status（仅当回合含 user 消息时才发）。
    const flushTurn = async (): Promise<void> => {
      if (turnEntries.length === 0) return;
      const entries = turnEntries;
      turnEntries = [];

      // 合并回合内所有合法计时记录：后写的区间覆盖先写的。
      const intervals = new Map<string, { startedAt: number; endedAt: number }>();
      let lastEndReason: TurnEndReason | undefined;
      let lastTimingAt: number | undefined;
      for (const entry of entries) {
        const record = parseTurnTimingRecord(entry);
        if (!record) continue;
        for (const [key, interval] of record.intervals) {
          intervals.set(key, interval);
        }
        lastEndReason = record.endReason;
        lastTimingAt = entryAtMs(entry);
      }

      const userEntry = entries.find(
        (entry) => entry.type === "message" && entry.message?.role === "user",
      );

      for (const entry of entries) {
        const at = entryAtMs(entry);
        if (entry.type === "custom") {
          if (entry.customType === TURN_TIMING_ENTRY) continue;
          const skillStateEvent = buildSkillStateEvent(entry);
          if (skillStateEvent) {
            envelopes.push(envelope(skillStateEvent, at));
          }
          envelopes.push(...(await buildImageTurnEvents(entry)));
          continue;
        }
        if (entry.type === "custom_message") {
          const injectedEvent = buildSessionContextInjectedEvent(entry);
          if (injectedEvent) {
            envelopes.push(envelope(injectedEvent, at));
          }
          continue;
        }
        if (entry.type !== "message") continue;
        const role = entry.message?.role;
        const rawContent = entry.message?.content;
        if (role === "toolResult") {
          const toolCallId = entry.message?.toolCallId;
          if (typeof toolCallId !== "string" || !pendingToolUses.has(toolCallId)) continue;
          pendingToolUses.delete(toolCallId);
          const msg = entry.message;
          const details = msg?.details;
          const msgContent = msg?.content;
          envelopes.push(
            envelope(
              {
                type: "tool-end",
                toolName: typeof msg?.toolName === "string" ? msg.toolName : "unknown",
                toolCallId,
                isError: details?.isError === true,
                result: details !== undefined ? { content: msgContent, details } : { content: msgContent },
              },
              at,
            ),
          );
          continue;
        }
        const blocks: SessionContentBlock[] = Array.isArray(rawContent)
          ? (rawContent as SessionContentBlock[])
          : typeof rawContent === "string"
            ? [{ type: "text", text: rawContent }]
            : [];

        if (role === "user") {
          // 回合开头的 user 条目整条合并为一条 user-message；夹带的 tool_result
          // 块仍逐块回放，保证 tool-start/tool-end 配对不丢。
          const text = extractText(rawContent);
          if (text.length > 0) {
            envelopes.push(envelope({ type: "user-message", text }, at));
          }
          for (const [blockIndex, block] of blocks.entries()) {
            if (block.type !== "tool_result") continue;
            envelopes.push(...replayBlocks(role, block, pendingToolUses, blockIndex, at));
          }
          continue;
        }

        for (const [blockIndex, block] of blocks.entries()) {
          if (role === "assistant" && block.type === "thinking") {
            // thinking 正文不再回放：计时条目里没有对应区间就整块跳过。
            const interval = intervals.get(`${entry.message?.timestamp}:${blockIndex}`);
            if (!interval) continue;
            envelopes.push(
              envelope({ type: "thinking-start", contentIndex: blockIndex }, interval.startedAt),
            );
            envelopes.push(
              envelope({ type: "thinking-end", contentIndex: blockIndex }, interval.endedAt),
            );
            continue;
          }
          envelopes.push(...replayBlocks(role, block, pendingToolUses, blockIndex, at));
        }
      }

      if (!userEntry) return;
      const reason = lastEndReason ?? turnEndReasonFromEntries(entries);
      let endedAtMs = lastTimingAt;
      if (endedAtMs === undefined) {
        for (let i = entries.length - 1; i >= 0; i--) {
          if (entries[i].type === "message") {
            endedAtMs = entryAtMs(entries[i]);
            break;
          }
        }
      }
      if (endedAtMs === undefined) {
        endedAtMs = entryAtMs(userEntry);
      }
      envelopes.push(
        envelope(
          { type: "status", runtimeState: "ready", turnEnd: { reason, final: true } },
          endedAtMs,
        ),
      );
    };

    for (const rawLine of content.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      let entry: SessionFileEntry;
      try {
        entry = JSON.parse(line) as SessionFileEntry;
      } catch {
        continue;
      }
      // The session header may not be the first line (a title slot can precede
      // it) — record its id so we can synthesize a session-opened event. The
      // renderer's restore replay depends on this to set currentSessionId;
      // without it the same-session guard in reduceTimeline fails and the first
      // post-restore session-opened wipes the replayed timeline.
      if (entry.type === "session" && typeof entry.id === "string" && entry.id.length > 0) {
        sessionHeaderId ??= entry.id;
        continue;
      }
      if (entry.type === "custom" || entry.type === "custom_message") {
        if (turnEntries.length > 0) {
          // 回合中段出现的 custom / custom_message 缓冲进当前回合，保持事件顺序。
          turnEntries.push(entry);
        } else {
          // 回合之间的条目即时回放。
          turnEntries.push(entry);
          await flushTurn();
        }
        continue;
      }
      if (entry.type !== "message") continue;
      if (entry.message?.role === "user") {
        // user 消息开启新回合：先落掉上一回合。
        await flushTurn();
      }
      turnEntries.push(entry);
    }
    await flushTurn();

    if (sessionHeaderId) {
      envelopes.unshift(
        envelope({
          type: "session-opened",
          sessionId: sessionHeaderId,
          sessionFile,
          modelOverrides: createEmptySessionModelOverrides(),
        }),
      );
    }

    return envelopes;
  }

  private async readSessionTitles(sessionDir: string): Promise<Record<string, string>> {
    const titlesPath = join(sessionDir, SESSION_TITLES_FILENAME);
    let raw: string;
    try {
      raw = await readFile(titlesPath, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return {};
      }
      throw error;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {};
      }
      const titles: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string" && value.trim().length > 0) {
          titles[key] = value;
        }
      }
      return titles;
    } catch {
      return {};
    }
  }

  private enqueueTitleWrite(sessionDir: string, sessionFile: string, title: string): Promise<void> {
    const run = this.titleWriteQueue.then(() =>
      this.writeSessionTitle(sessionDir, sessionFile, title),
    );
    this.titleWriteQueue = run.catch(() => {});
    return run;
  }

  private async writeSessionTitle(
    sessionDir: string,
    sessionFile: string,
    title: string,
  ): Promise<void> {
    const titlesPath = join(sessionDir, SESSION_TITLES_FILENAME);
    const tmpPath = `${titlesPath}.tmp`;
    const current = await this.readSessionTitles(sessionDir);
    const next = { ...current, [sessionFile]: title };
    try {
      await writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      await rename(tmpPath, titlesPath);
    } catch (error) {
      await rm(tmpPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  private async scanSessionFile(filePath: string): Promise<{
    path: string;
    id: string;
    created: Date;
    modified: Date;
    firstMessage: string;
  } | null> {
    try {
      const content = await readFile(filePath, "utf-8");
      const fileStat = await stat(filePath);
      const lines = content.split("\n").filter((line) => line.trim());

      if (lines.length === 0) return null;

      // Find the session header — it may not be the first line
      // (oh-my-pi inserts a title line before the session header).
      let headerIndex = -1;
      let sessionId: string | null = null;
      let sessionTimestamp: string | undefined;
      for (let i = 0; i < lines.length; i++) {
        try {
          const entry = JSON.parse(lines[i]) as SessionFileEntry;
          if (entry.type === "session" && entry.id) {
            headerIndex = i;
            sessionId = entry.id;
            sessionTimestamp = entry.timestamp;
            break;
          }
        } catch {
          continue;
        }
      }
      if (!sessionId) return null;

      let firstMessage = "";
      for (let i = headerIndex + 1; i < lines.length; i++) {
        try {
          const entry = JSON.parse(lines[i]) as SessionFileEntry;
          if (entry.type === "message" && entry.message?.role === "user") {
            const text = extractFirstUserText(entry.message.content);
            if (text) {
              firstMessage = text;
              break;
            }
          }
        } catch {
          continue;
        }
      }

      // 生图 turn 只写 custom 条目、没有 user message —— 用它的 prompt 兜底标题。
      if (!firstMessage) {
        for (let i = headerIndex + 1; i < lines.length; i++) {
          try {
            const entry = JSON.parse(lines[i]) as SessionFileEntry;
            if (entry.type !== "custom" || entry.customType !== IMAGE_TURN_ENTRY) {
              continue;
            }
            const data = entry.data;
            if (!data || typeof data !== "object" || Array.isArray(data)) continue;
            const prompt = (data as Record<string, unknown>).prompt;
            if (typeof prompt === "string" && prompt.length > 0) {
              firstMessage = prompt;
              break;
            }
          } catch {
            continue;
          }
        }
      }

      return {
        path: filePath,
        id: sessionId,
        created: sessionTimestamp ? new Date(sessionTimestamp) : fileStat.birthtime,
        modified: fileStat.mtime,
        firstMessage: firstMessage || "(no messages)",
      };
    } catch {
      return null;
    }
  }

  private toListItem(
    session: {
      path: string;
      id: string;
      created: Date;
      modified: Date;
      firstMessage: string;
    },
    currentSessionFile: string | null,
    customTitles: Record<string, string> = {},
  ): SessionListItem {
    const resolvedPath = resolve(session.path);
    const customTitle = customTitles[resolvedPath];
    const title = customTitle
      ? { title: customTitle, source: "custom" as SessionTitleSource }
      : deriveTitle(session);
    return {
      sessionId: session.id || basename(session.path, ".jsonl"),
      sessionFile: session.path,
      updatedAt: session.modified.toISOString(),
      createdAt: session.created.toISOString(),
      title: title.title,
      titleSource: title.source,
      isCurrent: currentSessionFile === resolvedPath,
    };
  }
}

function buildSessionContextInjectedEvent(
  entry: SessionFileEntry,
): Extract<RuntimeEvent, { type: "session-context-injected" }> | null {
  if (entry.customType !== "codewave-injected-session") return null;
  if (typeof entry.id !== "string" || entry.id.length === 0) return null;
  const details =
    entry.details && typeof entry.details === "object" && !Array.isArray(entry.details)
      ? (entry.details as Record<string, unknown>)
      : null;
  if (!details) return null;
  const source =
    typeof details.source === "string" && details.source.length > 0 ? details.source : null;
  const sessionFile =
    typeof details.sessionFile === "string" && details.sessionFile.length > 0
      ? details.sessionFile
      : null;
  const injectedAt =
    typeof details.injectedAt === "number" &&
    Number.isFinite(details.injectedAt) &&
    details.injectedAt > 0
      ? details.injectedAt
      : null;
  const summary = extractText(entry.content);
  if (!source || !sessionFile || injectedAt === null || summary.length === 0) return null;
  return {
    type: "session-context-injected",
    injectedSession: {
      id: entry.id,
      sessionFile,
      sessionTitle: source,
      focus:
        typeof details.focus === "string" && details.focus.length > 0 ? details.focus : null,
      summary,
      injectedAt,
      status: "injected",
    },
  };
}

// SDK skill gate extension 写入会话的审计条目 customType。
const SKILL_GATE_LEDGER_ENTRY = "codewave-skill-gate-ledger";
// main 把一次生图 turn 记入会话转录的 custom 条目（只存 cachedPath，不存 base64）。
const IMAGE_TURN_ENTRY = "codewave-image-turn";
// main 读取回合收尾原因与 thinking 时间区间的 custom 条目 customType（由 sidecar 写入）。
const TURN_TIMING_ENTRY = "codewave-turn-timing";

function isSkillGatePhase(value: unknown): value is SkillGatePhase {
  return (
    value === "discovered" ||
    value === "required" ||
    value === "loaded" ||
    value === "denied" ||
    value === "stale"
  );
}

function isSkillGateOrigin(value: unknown): value is SkillGateOrigin {
  return value === "always-apply" || value === "project-instruction";
}

function isSkillGateDenyCode(value: unknown): value is SkillGateDenyCode {
  return value === "SKILL_REQUIRED" || value === "SKILL_MISSING" || value === "SKILL_STALE";
}

/**
 * 把 SDK `{ type: "custom", customType: "codewave-skill-gate-ledger", data }`
 * 还原为 `skill-state` 运行时事件。版本、字段、字面量任一不合法都返回 null；
 * 若包含完整 skill 正文（body 字段）也拒绝，避免在恢复时泄露技能内容。
 */
function buildSkillStateEvent(
  entry: SessionFileEntry,
): Extract<RuntimeEvent, { type: "skill-state" }> | null {
  if (entry.type !== "custom") return null;
  if (entry.customType !== SKILL_GATE_LEDGER_ENTRY) return null;

  const data = entry.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;

  // 版本必须严格为 1，未知版本直接跳过。
  if (record.version !== 1) return null;

  // 不允许携带完整 skill 正文；只让 hash 通过。
  if ("body" in record) return null;

  const phase = record.phase;
  if (!isSkillGatePhase(phase)) return null;

  const skillName = record.skillName;
  if (typeof skillName !== "string" || skillName.length === 0) return null;

  const origin = record.origin;
  if (origin !== undefined && !isSkillGateOrigin(origin)) return null;

  const denyCode = record.denyCode;
  if (denyCode !== undefined && !isSkillGateDenyCode(denyCode)) return null;

  const timestamp = record.timestamp;
  if (typeof timestamp !== "number") return null;

  const contentHash = record.contentHash;
  if (contentHash !== undefined && typeof contentHash !== "string") return null;

  const toolName = record.toolName;
  if (toolName !== undefined && typeof toolName !== "string") return null;

  const event: Extract<RuntimeEvent, { type: "skill-state" }> = {
    type: "skill-state",
    phase,
    skillName,
  };
  if (origin !== undefined) event.origin = origin;
  if (contentHash !== undefined) event.contentHash = contentHash;
  if (denyCode !== undefined) event.denyCode = denyCode;
  if (toolName !== undefined) event.toolName = toolName;

  return event;
}

function isTurnEndReason(value: unknown): value is TurnEndReason {
  return value === "completed" || value === "aborted" || value === "error";
}

/**
 * 把 SDK `{ type: "custom", customType: "codewave-turn-timing", data }`
 * 还原为回合收尾原因 + thinking 时间区间表。版本、字段、字面量任一不合法都返回 null。
 */
function parseTurnTimingRecord(
  entry: SessionFileEntry,
): { endReason: TurnEndReason; intervals: Map<string, { startedAt: number; endedAt: number }> } | null {
  if (entry.type !== "custom") return null;
  if (entry.customType !== TURN_TIMING_ENTRY) return null;

  const data = entry.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;

  // 版本必须严格为 1，未知版本直接跳过。
  if (record.version !== 1) return null;

  const endReason = record.endReason;
  if (!isTurnEndReason(endReason)) return null;

  const rawThinking = record.thinking;
  if (!Array.isArray(rawThinking)) return null;

  const intervals = new Map<string, { startedAt: number; endedAt: number }>();
  for (const rawInterval of rawThinking) {
    if (!rawInterval || typeof rawInterval !== "object" || Array.isArray(rawInterval)) return null;
    const interval = rawInterval as Record<string, unknown>;
    const key = interval.key;
    const startedAt = interval.startedAt;
    const endedAt = interval.endedAt;
    if (typeof key !== "string") return null;
    if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return null;
    if (typeof endedAt !== "number" || !Number.isFinite(endedAt)) return null;
    intervals.set(key, { startedAt, endedAt });
  }

  return { endReason, intervals };
}

/** 会话条目的 timestamp（ISO 字符串）→ epoch ms；缺失或无法解析时返回 undefined。 */
function entryAtMs(entry: SessionFileEntry): number | undefined {
  if (!entry.timestamp) return undefined;
  const at = Date.parse(entry.timestamp);
  return Number.isNaN(at) ? undefined : at;
}

/** 无计时条目时按最后一条 assistant 消息的 stopReason 推导回合收尾原因。 */
function turnEndReasonFromEntries(entries: SessionFileEntry[]): TurnEndReason {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== "message" || entry.message?.role !== "assistant") continue;
    const stopReason = entry.message?.stopReason;
    if (stopReason === "aborted" || stopReason === "error") return stopReason;
    return "completed";
  }
  return "completed";
}

/**
 * 把 SDK `{ type: "custom", customType: "codewave-image-turn", data }`
 * 还原为 `user-message` + 每张图一个 `image-generated` 事件（b64 由缓存文件读取）。
 * 版本、字段、字面量任一不合法都返回空数组；单张图读取失败只跳过该图。
 */
async function buildImageTurnEvents(
  entry: SessionFileEntry,
): Promise<RuntimeEventEnvelope[]> {
  if (entry.type !== "custom") return [];
  if (entry.customType !== IMAGE_TURN_ENTRY) return [];

  const data = entry.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const record = data as Record<string, unknown>;

  // 版本必须严格为 1，未知版本直接跳过。
  if (record.version !== 1) return [];

  const prompt = record.prompt;
  if (typeof prompt !== "string" || prompt.length === 0) return [];

  const rawImages = record.images;
  if (!Array.isArray(rawImages)) return [];

  const images: Array<{ cachedPath: string; mimeType: string }> = [];
  for (const rawImage of rawImages) {
    if (!rawImage || typeof rawImage !== "object" || Array.isArray(rawImage)) return [];
    const image = rawImage as Record<string, unknown>;
    const cachedPath = image.cachedPath;
    const mimeType = image.mimeType;
    if (typeof cachedPath !== "string" || cachedPath.length === 0) return [];
    if (typeof mimeType !== "string" || mimeType.length === 0) return [];
    images.push({ cachedPath, mimeType });
  }

  const at = entryAtMs(entry);
  const events: RuntimeEventEnvelope[] = [
    envelope({ type: "user-message", text: prompt }, at),
  ];
  for (const image of images) {
    try {
      const b64 = (await readFile(image.cachedPath)).toString("base64");
      events.push(
        envelope({
          type: "image-generated",
          b64,
          mimeType: image.mimeType,
          cachedPath: image.cachedPath,
        }, at),
      );
    } catch (error) {
      console.error(
        "[project-session-catalog] failed to read cached image:",
        image.cachedPath,
        error,
      );
    }
  }

  return events;
}

function replayBlocks(
  role: string | undefined,
  block: SessionContentBlock,
  pendingToolUses: Map<string, { name?: string; input?: unknown }>,
  contentIndex: number,
  at?: number,
): RuntimeEventEnvelope[] {
  if (role === "assistant") {
    if (block.type === "text" && typeof block.text === "string") {
      return [envelope({ type: "text-delta", delta: block.text, contentIndex }, at)];
    }
    // thinking 块由回合 flush 依据计时条目处理，这里不再回放。
    if (block.type === "tool_use" && typeof block.id === "string") {
      pendingToolUses.set(block.id, { name: block.name, input: block.input });
      return [
        envelope({
          type: "tool-start",
          toolName: typeof block.name === "string" ? block.name : "unknown",
          toolCallId: block.id,
          args: block.input ?? null,
          contentIndex,
        }, at),
      ];
    }
    if (block.type === "toolCall" && typeof block.id === "string") {
      pendingToolUses.set(block.id, { name: block.name, input: block.arguments });
      return [
        envelope({
          type: "tool-start",
          toolName: typeof block.name === "string" ? block.name : "unknown",
          toolCallId: block.id,
          args: block.arguments ?? null,
          intent: typeof block.intent === "string" ? block.intent : undefined,
          contentIndex,
        }, at),
      ];
    }
  }

  if (role === "user" && block.type === "text" && typeof block.text === "string") {
    return [envelope({ type: "user-message", text: block.text }, at)];
  }

  if (role === "user" && block.type === "tool_result") {
    const toolUseId = block.tool_use_id;
    if (typeof toolUseId !== "string") return [];
    const pending = pendingToolUses.get(toolUseId);
    if (!pending) return [];
    pendingToolUses.delete(toolUseId);
    return [
      envelope({
        type: "tool-end",
        toolName: typeof pending.name === "string" ? pending.name : "unknown",
        toolCallId: toolUseId,
        isError: Boolean(block.is_error),
        result: block.content ?? null,
      }, at),
    ];
  }

  return [];
}

function envelope(event: RuntimeEventEnvelope["event"], at?: number): RuntimeEventEnvelope {
  return {
    // 只读恢复的历史 envelope —— 无活跃 handle，用占位身份字段满足类型。
    // renderer 只读查看时不会按 handle 路由，这些占位值不影响行为。
    handle: "readonly",
    runtimeInstanceId: "",
    generation: 0,
    eventSeq: -1,
    projectId: "restore",
    agentId: "default",
    sessionId: null,
    event,
    // 历史回放时间取会话条目 timestamp；缺省时不写 at 字段。
    ...(at !== undefined ? { at } : {}),
  };
}

function deriveTitle(session: { firstMessage: string; modified: Date }): { title: string; source: SessionTitleSource } {
  const firstMessage = normalizeTitle(session.firstMessage);
  if (firstMessage && firstMessage !== "(no messages)") {
    return { title: firstMessage, source: "first-user-message" };
  }

  const time = session.modified.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return { title: `New session · ${time}`, source: "fallback" };
}

function normalizeTitle(value: string | undefined): string | null {
  if (!value) return null;
  const compact = value
    .split(/\r?\n/)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!compact) return null;
  return compact.length > MAX_TITLE_LENGTH
    ? `${compact.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`
    : compact;
}
