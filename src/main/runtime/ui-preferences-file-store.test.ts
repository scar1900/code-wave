import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { UiPreferencesFileStore } from "./ui-preferences-file-store";

describe("UiPreferencesFileStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      dirs.map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it("returns the default locale when the file does not exist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const store = new UiPreferencesFileStore(join(dir, "ui-preferences.json"));

    await expect(store.getPreferences()).resolves.toEqual({
      locale: "zh-CN",
      lastView: "chat",
    });
  });

  it("persists and reloads a saved locale", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const store = new UiPreferencesFileStore(filePath);

    await store.setPreferences({ locale: "en-US" });

    const reloaded = new UiPreferencesFileStore(filePath);
    await expect(reloaded.getPreferences()).resolves.toEqual({
      locale: "en-US",
      lastView: "chat",
    });
  });

  it("falls back to the default locale when the JSON is corrupt", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    await writeFile(filePath, "{ not valid json", "utf8");

    const store = new UiPreferencesFileStore(filePath);
    await expect(store.getPreferences()).resolves.toEqual({
      locale: "zh-CN",
      lastView: "chat",
    });
  });

  it("falls back to the default locale when the stored value is unknown", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    await writeFile(filePath, JSON.stringify({ locale: "fr-FR" }), "utf8");

    const store = new UiPreferencesFileStore(filePath);
    await expect(store.getPreferences()).resolves.toEqual({
      locale: "zh-CN",
      lastView: "chat",
    });
  });

  it("re-throws filesystem errors other than ENOENT and parse errors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    // Pointing at a directory path triggers EISDIR (or similar) on read —
    // a real fs error that should propagate, not be swallowed as "missing".
    const store = new UiPreferencesFileStore(dir);

    await expect(store.getPreferences()).rejects.toThrow();
  });

  it("writes the locale field to disk in pretty JSON", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const store = new UiPreferencesFileStore(filePath);

    await store.setPreferences({ locale: "en-US" });

    const raw = await readFile(filePath, "utf8");
    expect(JSON.parse(raw)).toEqual({ locale: "en-US", lastView: "chat" });
  });

  it("persists the approval policy used by the composer controls", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const store = new UiPreferencesFileStore(filePath);

    await store.setPreferences({
      locale: "en-US",
      composerApprovalPolicy: "yolo",
    });

    await expect(store.getPreferences()).resolves.toEqual({
      locale: "en-US",
      lastView: "chat",
      composerApprovalPolicy: "yolo",
    });
  });

  it("persists last view, last project id, and window bounds", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const store = new UiPreferencesFileStore(filePath);

    await store.setPreferences({
      locale: "en-US",
      lastView: "settings",
      lastProjectId: "project-a",
      windowBounds: { width: 1200, height: 800, x: 40, y: 60 },
    });

    await expect(store.getPreferences()).resolves.toEqual({
      locale: "en-US",
      lastView: "settings",
      lastProjectId: "project-a",
      windowBounds: { width: 1200, height: 800, x: 40, y: 60 },
    });
  });

  it("recovers fields from a corrupt file with trailing junk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const corrupt = `${JSON.stringify(
      {
        locale: "en-US",
        lastView: "settings",
        lastProjectId: "project-a",
        composerApprovalPolicy: "yolo",
      },
      null,
      2,
    )}}}`;
    await writeFile(filePath, corrupt, "utf8");

    const store = new UiPreferencesFileStore(filePath);

    await expect(store.getPreferences()).resolves.toEqual({
      locale: "en-US",
      lastView: "settings",
      lastProjectId: "project-a",
      composerApprovalPolicy: "yolo",
    });
  });

  it("returns defaults when the file content is unrecoverable", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    await writeFile(filePath, "not json at all {{{", "utf8");

    const store = new UiPreferencesFileStore(filePath);

    await expect(store.getPreferences()).resolves.toEqual({
      locale: "zh-CN",
      lastView: "chat",
    });
  });

  it("does not leave a .tmp file after a successful setPreferences", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const store = new UiPreferencesFileStore(filePath);

    await store.setPreferences({ composerApprovalPolicy: "yolo" });

    const { stat } = await import("node:fs/promises");
    await expect(stat(`${filePath}.tmp`)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("writes a valid JSON file after concurrent setPreferences calls", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const store = new UiPreferencesFileStore(filePath);

    await Promise.all([
      store.setPreferences({ composerApprovalPolicy: "yolo" }),
      store.setPreferences({ locale: "en-US" }),
      store.setPreferences({ lastProjectId: "project-a" }),
    ]);

    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    expect(parsed.locale).toBe("en-US");
    expect(parsed.composerApprovalPolicy).toBe("yolo");
    expect(parsed.lastProjectId).toBe("project-a");
  });

  it("returns default external skill providers when nothing is persisted", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const store = new UiPreferencesFileStore(join(dir, "ui-preferences.json"));

    const toggles = await store.getExternalSkillProviders();
    expect(Object.keys(toggles).sort()).toEqual(
      [
        "agents",
        "claude",
        "claude-plugins",
        "cline",
        "codex",
        "cursor",
        "gemini",
        "github",
        "opencode",
        "vscode",
        "windsurf",
      ].sort(),
    );
    for (const value of Object.values(toggles)) {
      expect(value).toBe(false);
    }
  });

  it("persists a single external skill provider toggle and merges with prior state", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    const store = new UiPreferencesFileStore(filePath);

    await store.setExternalSkillProviders({ claude: true });
    let toggles = await store.getExternalSkillProviders();
    expect(toggles.claude).toBe(true);
    expect(toggles.codex).toBe(false);

    await store.setExternalSkillProviders({ codex: true });
    toggles = await store.getExternalSkillProviders();
    expect(toggles.claude).toBe(true);
    expect(toggles.codex).toBe(true);
    expect(toggles.cursor).toBe(false);
  });

  it("drops unknown keys when persisting external skill providers", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-ui-prefs-"));
    dirs.push(dir);
    const filePath = join(dir, "ui-preferences.json");
    await writeFile(
      filePath,
      JSON.stringify({
        externalSkillProviders: {
          claude: true,
          "future-cli": true,
          bogus: "not-a-bool",
        },
      }),
      "utf8",
    );

    const store = new UiPreferencesFileStore(filePath);
    const toggles = await store.getExternalSkillProviders();
    expect(toggles.claude).toBe(true);
    expect(Object.keys(toggles)).not.toContain("future-cli");
    expect(Object.keys(toggles)).not.toContain("bogus");
  });
});
