import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createProjectId } from "./project-id";
import { RecentProjectsFileStore } from "./recent-projects-file-store";

describe("RecentProjectsFileStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("keeps the newest project first and de-duplicates by projectId", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const store = new RecentProjectsFileStore(join(dir, "recent-projects.json"));

    await store.touchProject({
      projectId: "project-a",
      projectPath: "/tmp/a",
      lastOpenedAt: "2026-07-01T10:00:00.000Z",
    });
    await store.touchProject({
      projectId: "project-b",
      projectPath: "/tmp/b",
      lastOpenedAt: "2026-07-01T11:00:00.000Z",
    });
    await store.touchProject({
      projectId: "project-a",
      projectPath: "/tmp/a",
      lastOpenedAt: "2026-07-01T12:00:00.000Z",
      lastSessionId: "session-1",
    });
    await expect(store.listRecentProjects()).resolves.toEqual([
      {
        projectId: createProjectId("/tmp/a"),
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T12:00:00.000Z",
        lastSessionId: "session-1",
      },
      {
        projectId: createProjectId("/tmp/b"),
        projectPath: "/tmp/b",
        lastOpenedAt: "2026-07-01T11:00:00.000Z",
      },
    ]);
  });

  it("serializes concurrent updates without losing projects", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const store = new RecentProjectsFileStore(join(dir, "recent-projects.json"));

    await Promise.all([
      store.touchProject({
        projectId: "project-a",
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T10:00:00.000Z",
      }),
      store.touchProject({
        projectId: "project-b",
        projectPath: "/tmp/b",
        lastOpenedAt: "2026-07-01T11:00:00.000Z",
      }),
    ]);

    await expect(store.listRecentProjects()).resolves.toEqual([
      {
        projectId: createProjectId("/tmp/b"),
        projectPath: "/tmp/b",
        lastOpenedAt: "2026-07-01T11:00:00.000Z",
      },
      {
        projectId: createProjectId("/tmp/a"),
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T10:00:00.000Z",
      },
    ]);
  });

  it("rewrites a mismatched projectId to the path-derived id on touch", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const store = new RecentProjectsFileStore(join(dir, "recent-projects.json"));

    await store.touchProject({
      projectId: "wrong-id",
      projectPath: "/tmp/x",
      lastOpenedAt: "2026-07-01T10:00:00.000Z",
    });

    const projects = await store.listRecentProjects();
    expect(projects[0].projectId).toBe(createProjectId("/tmp/x"));
  });

  it("self-heals a crossed record on read and persists the fix", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const filePath = join(dir, "recent-projects.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        projects: [
          {
            projectId: "bad-id",
            projectPath: "/tmp/a",
            lastOpenedAt: "2026-07-01T10:00:00.000Z",
          },
          {
            projectId: createProjectId("/tmp/a"),
            projectPath: "/tmp/a",
            lastOpenedAt: "2026-07-01T11:00:00.000Z",
          },
        ],
      }),
      "utf8",
    );
    const store = new RecentProjectsFileStore(filePath);

    const projects = await store.listRecentProjects();

    expect(projects).toEqual([
      {
        projectId: createProjectId("/tmp/a"),
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T11:00:00.000Z",
      },
    ]);
    const raw = JSON.parse(await readFile(filePath, "utf8")) as {
      projects: { projectId: string }[];
    };
    expect(raw.projects).toHaveLength(1);
    expect(raw.projects[0].projectId).toBe(createProjectId("/tmp/a"));
  });

  it("keeps the newest record when healing merges entries with the same id", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const filePath = join(dir, "recent-projects.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        projects: [
          {
            projectId: "stale-id",
            projectPath: "/tmp/a",
            lastOpenedAt: "2026-07-01T10:00:00.000Z",
          },
          {
            projectId: "another-stale-id",
            projectPath: "/tmp/a",
            lastOpenedAt: "2026-07-01T09:00:00.000Z",
            lastSessionId: "session-old",
          },
        ],
      }),
      "utf8",
    );
    const store = new RecentProjectsFileStore(filePath);

    const projects = await store.listRecentProjects();

    expect(projects).toEqual([
      {
        projectId: createProjectId("/tmp/a"),
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T10:00:00.000Z",
      },
    ]);
  });

  it("archives a project out of recent and lists it in archived", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const store = new RecentProjectsFileStore(join(dir, "recent-projects.json"));

    await store.touchProject({
      projectId: "project-a",
      projectPath: "/tmp/a",
      lastOpenedAt: "2026-07-01T10:00:00.000Z",
    });
    await store.touchProject({
      projectId: "project-b",
      projectPath: "/tmp/b",
      lastOpenedAt: "2026-07-01T11:00:00.000Z",
    });

    await expect(store.archiveProject("/tmp/b")).resolves.toBe(true);

    await expect(store.listRecentProjects()).resolves.toEqual([
      {
        projectId: createProjectId("/tmp/a"),
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T10:00:00.000Z",
      },
    ]);
    await expect(store.listArchivedProjects()).resolves.toEqual([
      {
        projectId: createProjectId("/tmp/b"),
        projectPath: "/tmp/b",
        lastOpenedAt: "2026-07-01T11:00:00.000Z",
      },
    ]);
  });

  it("keeps a touched archived project in the archive and updates its record", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const store = new RecentProjectsFileStore(join(dir, "recent-projects.json"));

    await store.touchProject({
      projectId: "project-a",
      projectPath: "/tmp/a",
      lastOpenedAt: "2026-07-01T10:00:00.000Z",
    });
    await expect(store.archiveProject("/tmp/a")).resolves.toBe(true);

    await store.touchProject({
      projectId: "project-a",
      projectPath: "/tmp/a",
      lastOpenedAt: "2026-07-01T10:00:00.000Z",
      lastSessionId: "session-2",
    });

    await expect(store.listRecentProjects()).resolves.toEqual([]);
    await expect(store.listArchivedProjects()).resolves.toEqual([
      {
        projectId: createProjectId("/tmp/a"),
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T10:00:00.000Z",
        lastSessionId: "session-2",
      },
    ]);
  });

  it("unarchives a project back to the front of recent with a fresh timestamp", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const store = new RecentProjectsFileStore(join(dir, "recent-projects.json"));

    await store.touchProject({
      projectId: "project-b",
      projectPath: "/tmp/b",
      lastOpenedAt: "2026-07-01T11:00:00.000Z",
      lastSessionId: "session-b",
    });
    await store.touchProject({
      projectId: "project-a",
      projectPath: "/tmp/a",
      lastOpenedAt: "2026-07-01T12:00:00.000Z",
    });
    await expect(store.archiveProject("/tmp/b")).resolves.toBe(true);

    const before = Date.now();
    await expect(store.unarchiveProject("/tmp/b")).resolves.toBe(true);

    const projects = await store.listRecentProjects();
    expect(projects).toHaveLength(2);
    expect(projects[0].projectId).toBe(createProjectId("/tmp/b"));
    expect(projects[0].lastSessionId).toBe("session-b");
    expect(Date.parse(projects[0].lastOpenedAt)).toBeGreaterThanOrEqual(before);
    expect(projects[1]).toEqual({
      projectId: createProjectId("/tmp/a"),
      projectPath: "/tmp/a",
      lastOpenedAt: "2026-07-01T12:00:00.000Z",
    });
    await expect(store.listArchivedProjects()).resolves.toEqual([]);
  });

  it("reads archivedProjects as empty for legacy documents without the field", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const filePath = join(dir, "recent-projects.json");
    await writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        projects: [
          {
            projectId: createProjectId("/tmp/a"),
            projectPath: "/tmp/a",
            lastOpenedAt: "2026-07-01T10:00:00.000Z",
          },
        ],
      }),
      "utf8",
    );
    const store = new RecentProjectsFileStore(filePath);

    await expect(store.listArchivedProjects()).resolves.toEqual([]);
    await expect(store.listRecentProjects()).resolves.toEqual([
      {
        projectId: createProjectId("/tmp/a"),
        projectPath: "/tmp/a",
        lastOpenedAt: "2026-07-01T10:00:00.000Z",
      },
    ]);
  });

  it("returns false for unknown paths without touching the store file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-recent-projects-"));
    dirs.push(dir);
    const store = new RecentProjectsFileStore(join(dir, "recent-projects.json"));

    await expect(store.archiveProject("/tmp/missing")).resolves.toBe(false);
    await expect(store.unarchiveProject("/tmp/missing")).resolves.toBe(false);
    await expect(
      readFile(join(dir, "recent-projects.json"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});
