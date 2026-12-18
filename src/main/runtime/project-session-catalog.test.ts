import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ProjectSessionCatalog } from "./project-session-catalog";
import { RuntimeEventEnvelope } from "@shared/contracts/ipc";

describe("ProjectSessionCatalog", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function createSession(dir: string, name: string, message: string | null, modified: Date) {
    const file = join(dir, `${name}.jsonl`);
    const lines = [
      JSON.stringify({
        type: "session",
        id: name,
        timestamp: "2026-07-02T09:00:00.000Z",
      }),
    ];
    if (message) {
      lines.push(JSON.stringify({
        type: "message",
        id: `${name}-message`,
        timestamp: "2026-07-02T09:01:00.000Z",
        message: { role: "user", content: message },
      }));
    }
    await writeFile(file, `${lines.join("\n")}\n`, "utf8");
    await import("node:fs/promises").then(({ utimes }) => utimes(file, modified, modified));
    return file;
  }

  it("lists project sessions newest first with first user prompt titles", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
    dirs.push(dir);
    const older = await createSession(dir, "older", "inspect the auth flow", new Date("2026-07-02T08:00:00.000Z"));
    const newer = await createSession(dir, "newer", "fix the renderer restore state", new Date("2026-07-02T10:00:00.000Z"));
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

    const sessions = await catalog.listProjectSessions({
      projectPath: "/tmp/project-a",
      currentSessionFile: older,
    });

    expect(sessions.map((session) => session.sessionFile)).toEqual([newer, older]);
    expect(sessions[0]).toMatchObject({
      sessionId: "newer",
      title: "fix the renderer restore state",
      titleSource: "first-user-message",
      isCurrent: false,
    });
    expect(sessions[1]).toMatchObject({
      sessionId: "older",
      title: "inspect the auth flow",
      titleSource: "first-user-message",
      isCurrent: true,
    });
  });

  it("uses a safe fallback title when no user prompt is available", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
    dirs.push(dir);
    await createSession(dir, "empty", null, new Date("2026-07-02T10:30:00.000Z"));
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

    const [session] = await catalog.listProjectSessions({
      projectPath: "/tmp/project-a",
      currentSessionFile: null,
    });

    expect(session.title).toMatch(/^New session · /);
    expect(session.titleSource).toBe("fallback");
  });

  it("reports whether a session file exists before restore", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
    dirs.push(dir);
    const existing = await createSession(dir, "existing", "continue this one", new Date("2026-07-02T11:00:00.000Z"));
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

    await expect(catalog.sessionFileExists(existing)).resolves.toBe(true);
    await expect(catalog.sessionFileExists(join(dir, "missing.jsonl"))).resolves.toBe(false);
  });

  it("parses sessions with a title line before the session header (oh-my-pi format)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
    dirs.push(dir);
    const file = join(dir, "with-title.jsonl");
    const lines = [
      JSON.stringify({ type: "title", v: 1, title: "", updatedAt: "2026-07-02T11:00:00.000Z", pad: "" }),
      JSON.stringify({ type: "session", version: 3, id: "session-with-title", timestamp: "2026-07-02T11:00:00.000Z", cwd: "/tmp/project-a" }),
      JSON.stringify({ type: "message", id: "msg-1", timestamp: "2026-07-02T11:01:00.000Z", message: { role: "user", content: "review the PR" } }),
    ];
    await writeFile(file, `${lines.join("\n")}\n`, "utf8");
    const modified = new Date("2026-07-02T11:00:00.000Z");
    await import("node:fs/promises").then(({ utimes }) => utimes(file, modified, modified));

    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });
    const sessions = await catalog.listProjectSessions({
      projectPath: "/tmp/project-a",
      currentSessionFile: null,
    });

    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      sessionId: "session-with-title",
      title: "review the PR",
      titleSource: "first-user-message",
    });
  });

  it("extracts first user text from array-format content (oh-my-pi format)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
    dirs.push(dir);
    const file = join(dir, "array-content.jsonl");
    const lines = [
      JSON.stringify({ type: "session", id: "array-session", timestamp: "2026-07-02T12:00:00.000Z" }),
      JSON.stringify({ type: "message", id: "m1", timestamp: "2026-07-02T12:01:00.000Z", message: { role: "user", content: [{ type: "text", text: "review the architecture" }] } }),
    ];
    await writeFile(file, `${lines.join("\n")}\n`, "utf8");
    const modified = new Date("2026-07-02T12:00:00.000Z");
    await import("node:fs/promises").then(({ utimes }) => utimes(file, modified, modified));

    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });
    const sessions = await catalog.listProjectSessions({
      projectPath: "/tmp/project-a",
      currentSessionFile: null,
    });

    expect(sessions).toHaveLength(1);
    expect(sessions[0].title).toBe("review the architecture");
    expect(sessions[0].titleSource).toBe("first-user-message");
  });

  describe("readTranscript", () => {
    it("returns user and assistant messages in file order, skipping non-message rows", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const file = join(dir, "transcript.jsonl");
      const lines = [
        JSON.stringify({ type: "title", v: 1, title: "", updatedAt: "2026-07-02T09:00:00.000Z", pad: "" }),
        JSON.stringify({ type: "session", id: "transcript", timestamp: "2026-07-02T09:00:00.000Z" }),
        JSON.stringify({ type: "model_change", model: "gpt-4" }),
        JSON.stringify({ type: "thinking_level_change", level: "high" }),
        JSON.stringify({
          type: "message",
          message: { role: "user", content: "hello world" },
        }),
        JSON.stringify({
          type: "message",
          message: {
            role: "assistant",
            content: [{ type: "text", text: "hi " }, { type: "text", text: "there" }],
          },
        }),
        JSON.stringify({
          type: "message",
          message: { role: "user", content: [{ type: "text", text: "second prompt" }] },
        }),
      ];
      await writeFile(file, `${lines.join("\n")}\n`, "utf8");

      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });
      const messages = await catalog.readTranscript(file);

      expect(messages).toEqual([
        { role: "user", text: "hello world" },
        { role: "assistant", text: "hi there" },
        { role: "user", text: "second prompt" },
      ]);
    });

    it("throws ENOENT when the session file is missing", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      await expect(catalog.readTranscript(join(dir, "nope.jsonl"))).rejects.toThrow();
    });
  });

  describe("default session directory", () => {
    it("resolves to the oh-my-pi managed sessions root, not <projectPath>/.sessions", () => {
      const catalog = new ProjectSessionCatalog();
      const projectPath = "/tmp/code-wave-default-dir-test";
      const resolved = (catalog as unknown as {
        resolveSessionDir: (p: string) => string;
      }).resolveSessionDir(projectPath);

      // Must NOT be <projectPath>/.sessions (the old buggy default)
      expect(resolved).not.toBe(join(projectPath, ".sessions"));
      // Must live under ~/.omp/agent/sessions/
      expect(resolved.startsWith(join(homedir(), ".omp", "agent", "sessions"))).toBe(true);
    });
  });

  describe("custom session titles", () => {
    async function readTitlesFile(dir: string): Promise<Record<string, string>> {
      const raw = await readFile(join(dir, "session-titles.json"), "utf8");
      return JSON.parse(raw) as Record<string, string>;
    }

    it("falls back to default titles when the titles file is missing or corrupted", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      await createSession(dir, "plain", "default title source", new Date("2026-07-02T08:00:00.000Z"));
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      const [missing] = await catalog.listProjectSessions({ projectPath: "/tmp/project-a" });
      expect(missing.title).toBe("default title source");
      expect(missing.titleSource).toBe("first-user-message");

      await writeFile(join(dir, "session-titles.json"), "{not valid json", "utf8");
      const [corrupted] = await catalog.listProjectSessions({ projectPath: "/tmp/project-a" });
      expect(corrupted.title).toBe("default title source");
      expect(corrupted.titleSource).toBe("first-user-message");
    });

    it("ignores non-string and empty-string values in the titles file", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const file = await createSession(dir, "typed", "original title", new Date("2026-07-02T08:00:00.000Z"));
      await writeFile(
        join(dir, "session-titles.json"),
        JSON.stringify({ [file]: 42, other: "   " }),
        "utf8",
      );
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      const [session] = await catalog.listProjectSessions({ projectPath: "/tmp/project-a" });
      expect(session.title).toBe("original title");
      expect(session.titleSource).toBe("first-user-message");
    });

    it("keeps all keys across first and second writes", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const first = await createSession(dir, "first", "one", new Date("2026-07-02T08:00:00.000Z"));
      const second = await createSession(dir, "second", "two", new Date("2026-07-02T09:00:00.000Z"));
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      await catalog.renameSession({ sessionFile: first, title: "Renamed first" });
      expect(await readTitlesFile(dir)).toEqual({ [first]: "Renamed first" });

      await catalog.renameSession({ sessionFile: second, title: "Renamed second" });
      expect(await readTitlesFile(dir)).toEqual({
        [first]: "Renamed first",
        [second]: "Renamed second",
      });
    });

    it("serializes concurrent renames without losing keys or leaving .tmp files", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const files = await Promise.all(
        ["a", "b", "c", "d", "e"].map((name, index) =>
          createSession(dir, name, `message ${name}`, new Date(Date.UTC(2026, 6, 2, 8 + index))),
        ),
      );
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      await Promise.all(
        files.map((file, index) =>
          catalog.renameSession({ sessionFile: file, title: `Title ${index}` }),
        ),
      );

      const titles = await readTitlesFile(dir);
      expect(Object.keys(titles).sort()).toEqual(files.slice().sort());
      for (const [index, file] of files.entries()) {
        expect(titles[file]).toBe(`Title ${index}`);
      }
      const dirEntries = await readdir(dir);
      expect(dirEntries.filter((entry) => entry.endsWith(".tmp"))).toEqual([]);
    });

    it("overrides the derived title with the custom title in listProjectSessions", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const file = await createSession(dir, "custom", "derived title", new Date("2026-07-02T08:00:00.000Z"));
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      await catalog.renameSession({ sessionFile: file, title: "  My custom title  " });
      const [session] = await catalog.listProjectSessions({ projectPath: "/tmp/project-a" });

      expect(session.title).toBe("My custom title");
      expect(session.titleSource).toBe("custom");
    });

    it("rejects empty titles and missing session files", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const file = await createSession(dir, "guarded", "keep me", new Date("2026-07-02T08:00:00.000Z"));
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      await expect(
        catalog.renameSession({ sessionFile: file, title: "   " }),
      ).rejects.toThrow("Session title cannot be empty");
      await expect(
        catalog.renameSession({ sessionFile: join(dir, "missing.jsonl"), title: "nope" }),
      ).rejects.toThrow("Session not found");
    });

    it("returns the custom title from getSessionTitle after renaming", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const file = await createSession(dir, "titled", "derived from message", new Date("2026-07-02T08:00:00.000Z"));
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      await expect(catalog.getSessionTitle(file)).resolves.toBe("derived from message");

      await catalog.renameSession({ sessionFile: file, title: "Pinned title" });
      await expect(catalog.getSessionTitle(file)).resolves.toBe("Pinned title");
    });

    it("rejects getSessionTitle when the file has no valid session header", async () => {
      const dir = await mkdtemp(join(tmpdir(), "code-wave-session-catalog-"));
      dirs.push(dir);
      const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

      await expect(catalog.getSessionTitle(join(dir, "missing.jsonl"))).rejects.toThrow(
        "Session not found",
      );
      const noHeader = join(dir, "no-header.jsonl");
      await writeFile(
        noHeader,
        `${JSON.stringify({ type: "message", message: { role: "user", content: "hi" } })}\n`,
        "utf8",
      );
      await expect(catalog.getSessionTitle(noHeader)).rejects.toThrow("Session not found");
    });
  });
});

describe("ProjectSessionCatalog.readTranscriptEvents", () => {
  const eventDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(eventDirs.map((dir) => rm(dir, { recursive: true, force: true })));
    eventDirs.length = 0;
  });

  async function writeSessionFile(lines: unknown[]) {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-transcript-events-"));
    eventDirs.push(dir);
    const file = join(dir, "session.jsonl");
    const header = {
      type: "session",
      id: "test-session",
      timestamp: "2026-07-03T09:00:00.000Z",
    };
    await writeFile(
      file,
      [header, ...lines].map((l) => JSON.stringify(l)).join("\n") + "\n",
      "utf8",
    );
    return file;
  }

  function eventTypes(envelopes: RuntimeEventEnvelope[]) {
    return envelopes.map((e) => e.event.type);
  }

  it("prepends a synthesized session-opened envelope from the session header", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "hello world" }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    const first = envelopes[0].event;
    if (first.type !== "session-opened") throw new Error("expected session-opened");
    expect(first.sessionId).toBe("test-session");
    expect(first.sessionFile).toBe(file);
  });

  it("omits session-opened when the file has no session header", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-transcript-events-"));
    eventDirs.push(dir);
    const file = join(dir, "session.jsonl");
    const assistant = JSON.stringify({
      type: "message",
      message: { role: "assistant", content: [{ type: "text", text: "alive" }] },
    });
    await writeFile(file, `${assistant}\n`, "utf8");

    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });
    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["text-delta"]);
  });

  it("replays assistant text as a single text-delta envelope", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "hello world" }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
    const event = envelopes[1].event;
    if (event.type !== "text-delta") throw new Error("expected text-delta");
    expect(event.delta).toBe("hello world");
    expect(event.contentIndex).toBe(0);
  });

  it("replays a thinking block as a timed start/end pair when a timing entry covers it", async () => {
    const msgTimestamp = 1_752_000_000_000;
    const file = await writeSessionFile([
      {
        type: "message",
        timestamp: "2026-07-03T09:00:00.000Z",
        message: { role: "user", content: "think" },
      },
      {
        type: "message",
        timestamp: "2026-07-03T09:00:04.000Z",
        message: {
          role: "assistant",
          timestamp: msgTimestamp,
          content: [{ type: "thinking", thinking: "let me consider" }],
        },
      },
      {
        type: "custom",
        customType: "codewave-turn-timing",
        timestamp: "2026-07-03T09:00:05.000Z",
        data: {
          version: 1,
          endReason: "completed",
          thinking: [
            { key: `${msgTimestamp}:0`, startedAt: 1_752_000_000_100, endedAt: 1_752_000_000_900 },
          ],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "thinking-start",
      "thinking-end",
      "status",
    ]);
    const start = envelopes[2];
    const end = envelopes[3];
    if (start.event.type !== "thinking-start" || end.event.type !== "thinking-end") {
      throw new Error("expected thinking pair");
    }
    expect(start.event.contentIndex).toBe(0);
    expect(end.event.contentIndex).toBe(0);
    expect(start.at).toBe(1_752_000_000_100);
    expect(end.at).toBe(1_752_000_000_900);
  });

  it("replays multiple thinking blocks with distinct contentIndex values from timing intervals", async () => {
    const msgTimestamp = 1_752_000_000_500;
    const file = await writeSessionFile([
      {
        type: "message",
        timestamp: "2026-07-03T09:00:00.000Z",
        message: { role: "user", content: "think twice" },
      },
      {
        type: "message",
        timestamp: "2026-07-03T09:00:04.000Z",
        message: {
          role: "assistant",
          timestamp: msgTimestamp,
          content: [
            { type: "thinking", thinking: "first thought" },
            { type: "thinking", thinking: "second thought" },
          ],
        },
      },
      {
        type: "custom",
        customType: "codewave-turn-timing",
        timestamp: "2026-07-03T09:00:05.000Z",
        data: {
          version: 1,
          endReason: "completed",
          thinking: [
            { key: `${msgTimestamp}:0`, startedAt: 1_752_000_000_600, endedAt: 1_752_000_000_700 },
            { key: `${msgTimestamp}:1`, startedAt: 1_752_000_000_800, endedAt: 1_752_000_000_900 },
          ],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "thinking-start",
      "thinking-end",
      "thinking-start",
      "thinking-end",
      "status",
    ]);
    const start0 = envelopes[2];
    const start1 = envelopes[4];

    if (start0.event.type !== "thinking-start" || start1.event.type !== "thinking-start") {
      throw new Error("expected thinking-start");
    }
    expect(start0.event.contentIndex).toBe(0);
    expect(start1.event.contentIndex).toBe(1);
    expect(start0.at).toBe(1_752_000_000_600);
    expect(start1.at).toBe(1_752_000_000_800);
  });

  it("pairs tool_use and tool_result across assistant and user turns", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            { type: "text", text: "reading" },
            { type: "tool_use", id: "call_1", name: "read", input: { filePath: "/tmp/a.ts" } },
          ],
        },
      },
      {
        type: "message",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_1",
              content: "file contents",
              is_error: false,
            },
          ],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "text-delta",
      "tool-start",
      "tool-end",
      "status",
    ]);
    const start = envelopes[2].event;
    const end = envelopes[3].event;
    if (start.type !== "tool-start" || end.type !== "tool-end") throw new Error("wrong shape");
    expect(start.toolName).toBe("read");
    expect(start.args).toEqual({ filePath: "/tmp/a.ts" });
    expect((start as { contentIndex?: number }).contentIndex).toBe(1);
    expect(end.isError).toBe(false);
    expect(end.result).toBe("file contents");
  });

  it("skips tool_result with no matching tool_use and keeps replaying", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "orphan",
              content: "no match",
              is_error: false,
            },
          ],
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "ok" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);
    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta", "status"]);
  });

  it("replays SDK toolCall blocks and toolResult messages as tool-start/tool-end pairs", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            { type: "text", text: "reading" },
            {
              type: "toolCall",
              id: "call_1",
              name: "bash",
              arguments: { command: "ls" },
              intent: "列目录",
              streamIndex: 0,
            },
          ],
        },
      },
      {
        type: "message",
        id: "msg-2",
        parentId: "msg-1",
        timestamp: "2026-07-03T09:00:01.000Z",
        message: {
          role: "toolResult",
          toolCallId: "call_1",
          toolName: "bash",
          content: [{ type: "text", text: "out" }],
          details: { isError: true, error: "boom" },
        },
      },
      // toolResult 不结束回合；垫一条 user 开启第二回合，把第一回合收在 status 上。
      {
        type: "message",
        timestamp: "2026-07-03T09:00:02.000Z",
        message: { role: "user", content: "next" },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "text-delta",
      "tool-start",
      "tool-end",
      "user-message",
      "status",
    ]);
    // 首回合无 user entry，不产生 turnEnd status；末尾 status 属于第二回合。
    const status0 = envelopes[5];
    if (status0.event.type !== "status") throw new Error("expected status");
    expect(status0.event.turnEnd).toEqual({ reason: "completed", final: true });
    const start = envelopes[2].event;
    if (start.type !== "tool-start") throw new Error("expected tool-start");
    expect(start.toolName).toBe("bash");
    expect(start.toolCallId).toBe("call_1");
    expect(start.args).toEqual({ command: "ls" });
    expect(start.intent).toBe("列目录");
    expect(start.contentIndex).toBe(1);
    const end = envelopes[3].event;
    if (end.type !== "tool-end") throw new Error("expected tool-end");
    expect(end.toolName).toBe("bash");
    expect(end.toolCallId).toBe("call_1");
    expect(end.isError).toBe(true);
    expect(end.result).toEqual({
      content: [{ type: "text", text: "out" }],
      details: { isError: true, error: "boom" },
    });
  });

  it("keeps edit diff details on tool-end so file changes can be restored", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              id: "call_edit",
              name: "edit",
              arguments: { path: "/tmp/a.ts", edits: [{ old_text: "a", new_text: "b" }] },
            },
          ],
        },
      },
      {
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "call_edit",
          toolName: "edit",
          content: [{ type: "text", text: "edited" }],
          details: { oldText: "a", newText: "b", diff: "-a\n+b", path: "/tmp/a.ts" },
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "tool-start", "tool-end"]);
    const end = envelopes[2].event;
    if (end.type !== "tool-end") throw new Error("expected tool-end");
    expect(end.isError).toBe(false);
    const result = end.result as { details?: Record<string, unknown> };
    expect(result.details).toEqual({
      oldText: "a",
      newText: "b",
      diff: "-a\n+b",
      path: "/tmp/a.ts",
    });
  });

  it("pairs multiple toolCall blocks in one message with their toolResult messages", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            { type: "toolCall", id: "call_1", name: "read", arguments: { filePath: "/tmp/a.ts" } },
            { type: "toolCall", id: "call_2", name: "grep", arguments: { pattern: "needle" } },
          ],
        },
      },
      {
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "call_1",
          toolName: "read",
          content: [{ type: "text", text: "a" }],
          details: {},
        },
      },
      {
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "call_2",
          toolName: "grep",
          content: [{ type: "text", text: "b" }],
          details: {},
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "tool-start",
      "tool-start",
      "tool-end",
      "tool-end",
    ]);
    const pairs = envelopes.slice(1).map((e) => {
      if (e.event.type !== "tool-start" && e.event.type !== "tool-end") {
        throw new Error("expected tool events");
      }
      return `${e.event.type}:${e.event.toolCallId}:${e.event.toolName}`;
    });
    expect(pairs).toEqual([
      "tool-start:call_1:read",
      "tool-start:call_2:grep",
      "tool-end:call_1:read",
      "tool-end:call_2:grep",
    ]);
  });

  it("skips an orphan toolResult message and keeps replaying later messages", async () => {
    const file = await writeSessionFile([
      // 垫一条 user 开启回合，把 toolResult 保持在回合缓冲里回放。
      {
        type: "message",
        message: { role: "user", content: "go" },
      },
      {
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "call_missing",
          toolName: "bash",
          content: [{ type: "text", text: "no match" }],
          details: {},
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "still here" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);
    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "text-delta",
      "status",
    ]);
    const status = envelopes[3].event;
    if (status.type !== "status") throw new Error("expected status");
    expect(status.turnEnd).toEqual({ reason: "completed", final: true });
  });

  it("treats a truncated toolCall without arguments as a null-args tool-start", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id: "call_partial", name: "write", streamIndex: 1 }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "tool-start"]);
    const start = envelopes[1].event;
    if (start.type !== "tool-start") throw new Error("expected tool-start");
    expect(start.toolName).toBe("write");
    expect(start.toolCallId).toBe("call_partial");
    expect(start.args).toBeNull();
  });

  it("skips corrupted JSON lines silently", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-transcript-events-"));
    eventDirs.push(dir);
    const file = join(dir, "session.jsonl");
    const header = JSON.stringify({ type: "session", id: "x", timestamp: "2026-07-03T09:00:00.000Z" });
    const assistant = JSON.stringify({
      type: "message",
      message: { role: "assistant", content: [{ type: "text", text: "alive" }] },
    });
    await writeFile(file, `${header}\n{not json\n${assistant}\n`, "utf8");

    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });
    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
  });

  it("replays user text block as user-message envelope", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        timestamp: "2026-07-03T09:00:00.000Z",
        message: {
          role: "user",
          content: [{ type: "text", text: "hello?" }],
        },
      },
      {
        type: "message",
        timestamp: "2026-07-03T09:00:01.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "hi there" }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "text-delta",
      "status",
    ]);
    const userEvent = envelopes[1].event;
    if (userEvent.type !== "user-message") throw new Error("expected user-message");
    expect(userEvent.text).toBe("hello?");
    const status = envelopes[3];
    if (status.event.type !== "status") throw new Error("expected status");
    expect(status.event.turnEnd).toEqual({ reason: "completed", final: true });
    // status 的 at 回落到回合内最后一条 message 条目的 timestamp。
    expect(status.at).toBe(Date.parse("2026-07-03T09:00:01.000Z"));
    expect(envelopes[1].at).toBe(Date.parse("2026-07-03T09:00:00.000Z"));
    expect(envelopes[2].at).toBe(Date.parse("2026-07-03T09:00:01.000Z"));
  });

  it("replays string-form user content as user-message", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: { role: "user", content: "ping" },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "pong" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "user-message", "text-delta", "status"]);
    const userEvent = envelopes[1].event;
    if (userEvent.type !== "user-message") throw new Error("expected user-message");
    expect(userEvent.text).toBe("ping");
  });

  it("restores a persisted codewave-injected-session custom message as a session-context-injected event", async () => {
    const file = await writeSessionFile([
      {
        type: "custom_message",
        id: "cm-1",
        timestamp: "2026-07-03T09:05:00.000Z",
        customType: "codewave-injected-session",
        content: "The source session decided to keep sessions project-scoped.",
        display: false,
        attribution: "user",
        details: {
          source: "Source session title",
          sessionFile: "/tmp/project-a/source.jsonl",
          focus: "session scoping",
          injectedAt: 1_751_000_000_000,
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "session-context-injected"]);
    const event = envelopes[1].event;
    if (event.type !== "session-context-injected") throw new Error("expected session-context-injected");
    expect(event.injectedSession).toEqual({
      id: "cm-1",
      sessionFile: "/tmp/project-a/source.jsonl",
      sessionTitle: "Source session title",
      focus: "session scoping",
      summary: "The source session decided to keep sessions project-scoped.",
      injectedAt: 1_751_000_000_000,
      status: "injected",
    });
    expect(event.injectedSession).not.toHaveProperty("error");
  });

  it("normalizes a missing or empty focus to null in restored injected sessions", async () => {
    const file = await writeSessionFile([
      {
        type: "custom_message",
        id: "cm-1",
        customType: "codewave-injected-session",
        content: "summary",
        display: false,
        details: {
          source: "Source",
          sessionFile: "/tmp/project-a/source.jsonl",
          focus: "",
          injectedAt: 1_751_000_000_000,
        },
      },
      {
        type: "custom_message",
        id: "cm-2",
        customType: "codewave-injected-session",
        content: "summary 2",
        display: false,
        details: {
          source: "Source 2",
          sessionFile: "/tmp/project-a/source-2.jsonl",
          injectedAt: 1_751_000_000_001,
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "session-context-injected",
      "session-context-injected",
    ]);
    const first = envelopes[1].event;
    const second = envelopes[2].event;
    if (first.type !== "session-context-injected" || second.type !== "session-context-injected") {
      throw new Error("expected session-context-injected");
    }
    expect(first.injectedSession.focus).toBeNull();
    expect(second.injectedSession.focus).toBeNull();
  });

  it("skips custom messages with other customType values", async () => {
    const file = await writeSessionFile([
      {
        type: "custom_message",
        id: "cm-1",
        customType: "handoff",
        content: "unrelated",
        display: false,
        details: {},
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "still alive" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
  });

  it("skips injected-session records with invalid fields without breaking the rest of the transcript", async () => {
    const validDetails = {
      source: "Source",
      sessionFile: "/tmp/project-a/source.jsonl",
      focus: null,
      injectedAt: 1_751_000_000_000,
    };
    const file = await writeSessionFile([
      { type: "custom_message", customType: "codewave-injected-session", content: "no id", display: false, details: validDetails },
      { type: "custom_message", id: "cm-2", customType: "codewave-injected-session", content: "", display: false, details: validDetails },
      { type: "custom_message", id: "cm-3", customType: "codewave-injected-session", content: "no source", display: false, details: { ...validDetails, source: "" } },
      { type: "custom_message", id: "cm-4", customType: "codewave-injected-session", content: "no file", display: false, details: { ...validDetails, sessionFile: 42 } },
      { type: "custom_message", id: "cm-5", customType: "codewave-injected-session", content: "no time", display: false, details: { ...validDetails, injectedAt: "yesterday" } },
      { type: "custom_message", id: "cm-6", customType: "codewave-injected-session", content: "no details", display: false },
      {
        type: "custom_message",
        id: "cm-7",
        customType: "codewave-injected-session",
        content: "valid",
        display: false,
        details: validDetails,
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "after" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "session-context-injected", "text-delta"]);
    const event = envelopes[1].event;
    if (event.type !== "session-context-injected") throw new Error("expected session-context-injected");
    expect(event.injectedSession.id).toBe("cm-7");
    expect(event.injectedSession.summary).toBe("valid");
  });

  it("restores a version-1 codewave-skill-gate-ledger entry with phase loaded into a skill-state envelope", async () => {
    const file = await writeSessionFile([
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "loaded",
          skillName: "required-skill",
          origin: "always-apply",
          sessionId: "s1",
          loopId: "l1",
          contentHash: "abc123",
          timestamp: 1_752_230_000_000,
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "skill-state"]);
    const event = envelopes[1].event;
    if (event.type !== "skill-state") throw new Error("expected skill-state");
    expect(event.skillName).toBe("required-skill");
    expect(event.phase).toBe("loaded");
    expect(event.origin).toBe("always-apply");
    expect(event.contentHash).toBe("abc123");
    expect(event).not.toHaveProperty("sessionId");
    expect(event).not.toHaveProperty("loopId");
    expect(event).not.toHaveProperty("timestamp");
  });

  it("restores a denied ledger entry including denyCode and toolName", async () => {
    const file = await writeSessionFile([
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "denied",
          skillName: "required-skill",
          origin: "project-instruction",
          sessionId: "s1",
          loopId: "l1",
          denyCode: "SKILL_REQUIRED",
          toolName: "edit",
          timestamp: 1_752_230_000_001,
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "skill-state"]);
    const event = envelopes[1].event;
    if (event.type !== "skill-state") throw new Error("expected skill-state");
    expect(event.skillName).toBe("required-skill");
    expect(event.phase).toBe("denied");
    expect(event.origin).toBe("project-instruction");
    expect(event.denyCode).toBe("SKILL_REQUIRED");
    expect(event.toolName).toBe("edit");
  });

  it("skips ledger entries with version other than 1 silently", async () => {
    const file = await writeSessionFile([
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 2,
          phase: "loaded",
          skillName: "required-skill",
          sessionId: "s1",
          loopId: "l1",
          timestamp: 1_752_230_000_002,
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "after" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
  });

  it("skips ledger entries with an invalid phase literal silently", async () => {
    const file = await writeSessionFile([
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "approved",
          skillName: "required-skill",
          sessionId: "s1",
          loopId: "l1",
          timestamp: 1_752_230_000_003,
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "after" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
  });

  it("skips ledger entries with an invalid origin literal silently", async () => {
    const file = await writeSessionFile([
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "loaded",
          skillName: "required-skill",
          origin: "manual",
          sessionId: "s1",
          loopId: "l1",
          timestamp: 1_752_230_000_004,
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "after" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
  });

  it("skips ledger entries missing a valid skillName silently", async () => {
    const file = await writeSessionFile([
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "loaded",
          sessionId: "s1",
          loopId: "l1",
          timestamp: 1_752_230_000_005,
        },
      },
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "loaded",
          skillName: "",
          sessionId: "s1",
          loopId: "l1",
          timestamp: 1_752_230_000_006,
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "after" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
  });

  it("skips ledger entries that include a body field to avoid leaking skill content", async () => {
    const file = await writeSessionFile([
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "loaded",
          skillName: "required-skill",
          sessionId: "s1",
          loopId: "l1",
          body: "# secret skill content",
          timestamp: 1_752_230_000_007,
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "after" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual(["session-opened", "text-delta"]);
  });

  it("replays a ledger entry alongside regular message entries without breaking order", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        message: { role: "user", content: "hello" },
      },
      {
        type: "custom",
        customType: "codewave-skill-gate-ledger",
        data: {
          version: 1,
          phase: "required",
          skillName: "required-skill",
          origin: "project-instruction",
          sessionId: "s1",
          loopId: "l1",
          timestamp: 1_752_230_000_008,
        },
      },
      {
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "ack" }] },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "skill-state",
      "text-delta",
      "status",
    ]);
    const requiredEvent = envelopes[2].event;
    if (requiredEvent.type !== "skill-state") throw new Error("expected skill-state");
    expect(requiredEvent.phase).toBe("required");
    expect(requiredEvent.skillName).toBe("required-skill");
    expect(requiredEvent.origin).toBe("project-instruction");
  });

  it("derives turnEnd from the last assistant stopReason when no timing entry exists", async () => {
    const file = await writeSessionFile([
      {
        type: "message",
        timestamp: "2026-07-03T09:00:00.000Z",
        message: { role: "user", content: "go" },
      },
      {
        type: "message",
        timestamp: "2026-07-03T09:00:04.000Z",
        message: {
          role: "assistant",
          timestamp: 1_752_000_000_999,
          stopReason: "aborted",
          content: [{ type: "thinking", thinking: "中断的思考" }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    // 无计时条目：thinking 不回放，turnEnd 由 stopReason 推导，at 用最后一条 message 的 timestamp。
    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "status",
    ]);
    const status = envelopes[2];
    if (status.event.type !== "status") throw new Error("expected status");
    expect(status.event.turnEnd).toEqual({ reason: "aborted", final: true });
    expect(status.at).toBe(Date.parse("2026-07-03T09:00:04.000Z"));
  });

  it("ignores codewave-turn-timing entries with an unknown version", async () => {
    const msgTimestamp = 1_752_000_001_000;
    const file = await writeSessionFile([
      {
        type: "message",
        timestamp: "2026-07-03T09:00:00.000Z",
        message: { role: "user", content: "go" },
      },
      {
        type: "message",
        timestamp: "2026-07-03T09:00:04.000Z",
        message: {
          role: "assistant",
          timestamp: msgTimestamp,
          stopReason: "aborted",
          content: [{ type: "thinking", thinking: "被忽略的思考" }],
        },
      },
      {
        type: "custom",
        customType: "codewave-turn-timing",
        timestamp: "2026-07-03T09:00:05.000Z",
        data: {
          version: 2,
          endReason: "error",
          thinking: [{ key: `${msgTimestamp}:0`, startedAt: 1, endedAt: 2 }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    // version:2 的计时条目整体忽略：thinking 不回放，turnEnd 回落到 stopReason 推导，
    // at 回落到最后一条 message 条目。
    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "status",
    ]);
    const status = envelopes[2];
    if (status.event.type !== "status") throw new Error("expected status");
    expect(status.event.turnEnd).toEqual({ reason: "aborted", final: true });
    expect(status.at).toBe(Date.parse("2026-07-03T09:00:04.000Z"));
  });

  it("emits a timed thinking pair plus aborted turn status from a timing entry", async () => {
    const msgTimestamp = 1_752_000_002_000;
    const file = await writeSessionFile([
      {
        type: "message",
        timestamp: "2026-07-03T09:00:00.000Z",
        message: { role: "user", content: "go" },
      },
      {
        type: "message",
        timestamp: "2026-07-03T09:00:04.000Z",
        message: {
          role: "assistant",
          timestamp: msgTimestamp,
          content: [{ type: "thinking", thinking: "思考" }],
        },
      },
      {
        type: "custom",
        customType: "codewave-turn-timing",
        timestamp: "2026-07-03T09:00:05.000Z",
        data: {
          version: 1,
          endReason: "aborted",
          thinking: [
            { key: `${msgTimestamp}:0`, startedAt: 1_752_000_002_100, endedAt: 1_752_000_002_800 },
          ],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => file });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(eventTypes(envelopes)).toEqual([
      "session-opened",
      "user-message",
      "thinking-start",
      "thinking-end",
      "status",
    ]);
    const start = envelopes[2];
    const end = envelopes[3];
    const status = envelopes[4];
    if (start.event.type !== "thinking-start" || end.event.type !== "thinking-end") {
      throw new Error("expected thinking pair");
    }
    if (status.event.type !== "status") throw new Error("expected status");
    expect(start.event.contentIndex).toBe(0);
    expect(end.event.contentIndex).toBe(0);
    expect(start.at).toBe(1_752_000_002_100);
    expect(end.at).toBe(1_752_000_002_800);
    expect(status.event.turnEnd).toEqual({ reason: "aborted", final: true });
    // status 的 at 优先取计时条目自身的 timestamp。
    expect(status.at).toBe(Date.parse("2026-07-03T09:00:05.000Z"));
  });
});

describe("ProjectSessionCatalog image turn entries", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
    dirs.length = 0;
  });

  async function writeImageTurnSession(
    buildLines: (dir: string) => unknown[],
    files: Record<string, Buffer | string> = {},
  ) {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-image-turn-"));
    dirs.push(dir);
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(dir, name), content);
    }
    const file = join(dir, "session.jsonl");
    const header = { type: "session", id: "s1" };
    await writeFile(
      file,
      [header, ...buildLines(dir)].map((line) => JSON.stringify(line)).join("\n") + "\n",
      "utf8",
    );
    return { dir, file };
  }

  it("replays an image turn entry as a user message plus image-generated events", async () => {
    const pngBytes = Buffer.from("fake-png-bytes");
    const { dir, file } = await writeImageTurnSession(
      (dir) => [
        {
          type: "custom",
          customType: "codewave-image-turn",
          data: {
            version: 1,
            prompt: "画一只猫",
            providerId: "p1",
            images: [{ cachedPath: join(dir, "cat.png"), mimeType: "image/png" }],
          },
        },
      ],
      { "cat.png": pngBytes },
    );
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(envelopes.map((e) => e.event.type)).toEqual([
      "session-opened",
      "user-message",
      "image-generated",
    ]);
    const userEvent = envelopes[1].event;
    if (userEvent.type !== "user-message") throw new Error("expected user-message");
    expect(userEvent.text).toBe("画一只猫");
    const imageEvent = envelopes[2].event;
    if (imageEvent.type !== "image-generated") throw new Error("expected image-generated");
    expect(imageEvent.b64).toBe(pngBytes.toString("base64"));
    expect(imageEvent.mimeType).toBe("image/png");
    expect(imageEvent.cachedPath).toBe(join(dir, "cat.png"));
  });

  it("skips unreadable cached images without dropping the user message", async () => {
    const { dir, file } = await writeImageTurnSession((dir) => [
      {
        type: "custom",
        customType: "codewave-image-turn",
        data: {
          version: 1,
          prompt: "画一只狗",
          providerId: "p1",
          images: [{ cachedPath: join(dir, "missing.png"), mimeType: "image/png" }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

    const envelopes = await catalog.readTranscriptEvents(file);

    expect(envelopes.map((e) => e.event.type)).toEqual(["session-opened", "user-message"]);
    const userEvent = envelopes[1].event;
    if (userEvent.type !== "user-message") throw new Error("expected user-message");
    expect(userEvent.text).toBe("画一只狗");
  });

  it("ignores image turn entries with an unknown version or a non-string prompt", async () => {
    const { dir, file } = await writeImageTurnSession((dir) => [
      {
        type: "custom",
        customType: "codewave-image-turn",
        data: {
          version: 2,
          prompt: "画一只鸟",
          providerId: "p1",
          images: [{ cachedPath: join(dir, "bird.png"), mimeType: "image/png" }],
        },
      },
      {
        type: "custom",
        customType: "codewave-image-turn",
        data: {
          version: 1,
          prompt: 42,
          providerId: "p1",
          images: [{ cachedPath: join(dir, "fish.png"), mimeType: "image/png" }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

    const envelopes = await catalog.readTranscriptEvents(file);

    const replayedTypes = envelopes
      .map((e) => e.event.type)
      .filter((type) => type === "user-message" || type === "image-generated");
    expect(replayedTypes).toEqual([]);
  });

  it("uses the image turn prompt as the list title when no user message exists", async () => {
    const { dir, file } = await writeImageTurnSession((dir) => [
      {
        type: "custom",
        customType: "codewave-image-turn",
        data: {
          version: 1,
          prompt: "画一只猫",
          providerId: "p1",
          images: [{ cachedPath: join(dir, "cat.png"), mimeType: "image/png" }],
        },
      },
    ]);
    const catalog = new ProjectSessionCatalog({ resolveSessionDir: () => dir });

    const sessions = await catalog.listProjectSessions({
      projectPath: "/tmp/project-a",
      currentSessionFile: null,
    });

    expect(sessions).toHaveLength(1);
    expect(sessions[0].sessionFile).toBe(file);
    expect(sessions[0].title).toBe("画一只猫");
  });
});
