import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { RecentProjectRecord } from "@shared/contracts/ipc";
import { createProjectId } from "./project-id";

type RecentProjectsDocument = {
  version: 1;
  projects: RecentProjectRecord[];
  archivedProjects: RecentProjectRecord[];
};

const EMPTY_DOCUMENT: RecentProjectsDocument = {
  version: 1,
  projects: [],
  archivedProjects: [],
};

/** 按路径重算 projectId，修正交叉记录并按 id 去重（同 id 保留最近打开的一条）。返回是否发生修正。 */
function healEntries(entries: RecentProjectRecord[]): {
  entries: RecentProjectRecord[];
  changed: boolean;
} {
  let changed = false;
  const healed = entries.map((entry) => {
    const canonicalId = createProjectId(entry.projectPath);
    if (entry.projectId === canonicalId) {
      return entry;
    }
    changed = true;
    return { ...entry, projectId: canonicalId };
  });
  const byId = new Map<string, RecentProjectRecord>();
  for (const entry of healed) {
    const existing = byId.get(entry.projectId);
    if (existing === undefined) {
      byId.set(entry.projectId, entry);
      continue;
    }
    changed = true;
    const existingTime = Date.parse(existing.lastOpenedAt) || 0;
    const entryTime = Date.parse(entry.lastOpenedAt) || 0;
    if (entryTime > existingTime) {
      byId.set(entry.projectId, entry);
    }
  }
  return { entries: changed ? [...byId.values()] : entries, changed };
}

export class RecentProjectsFileStore {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async listRecentProjects(): Promise<RecentProjectRecord[]> {
    const run = async (): Promise<RecentProjectRecord[]> => {
      const document = await this.readHealedDocument();
      return document.projects;
    };
    return this.enqueue(run);
  }

  async listArchivedProjects(): Promise<RecentProjectRecord[]> {
    const run = async (): Promise<RecentProjectRecord[]> => {
      const document = await this.readHealedDocument();
      return document.archivedProjects;
    };
    return this.enqueue(run);
  }

  async touchProject(project: RecentProjectRecord): Promise<void> {
    // id 以路径派生为准，防止传入的交叉 projectId 让脏记录自我延续。
    const canonical: RecentProjectRecord = {
      ...project,
      projectId: createProjectId(project.projectPath),
    };
    const run = async (): Promise<void> => {
      const document = await this.readDocument();
      this.healDocument(document);
      const archivedIndex = document.archivedProjects.findIndex(
        (entry) => entry.projectId === canonical.projectId,
      );
      if (archivedIndex !== -1) {
        document.archivedProjects = document.archivedProjects.map(
          (entry, index) => (index === archivedIndex ? canonical : entry),
        );
        await this.writeDocument(document);
        return;
      }
      document.archivedProjects = document.archivedProjects.filter(
        (entry) => entry.projectId !== canonical.projectId,
      );
      const deduped = document.projects.filter(
        (entry) => entry.projectId !== canonical.projectId,
      );
      document.projects = [canonical, ...deduped].slice(0, 12);
      await this.writeDocument(document);
    };
    return this.enqueue(run);
  }

  async archiveProject(projectPath: string): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const document = await this.readDocument();
      this.healDocument(document);
      const projectId = createProjectId(projectPath);
      const index = document.projects.findIndex(
        (entry) => entry.projectId === projectId,
      );
      if (index === -1) {
        return false;
      }
      const [record] = document.projects.splice(index, 1);
      document.archivedProjects = [
        record,
        ...document.archivedProjects.filter(
          (entry) => entry.projectId !== projectId,
        ),
      ];
      await this.writeDocument(document);
      return true;
    };
    return this.enqueue(run);
  }

  async unarchiveProject(projectPath: string): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const document = await this.readDocument();
      this.healDocument(document);
      const projectId = createProjectId(projectPath);
      const index = document.archivedProjects.findIndex(
        (entry) => entry.projectId === projectId,
      );
      if (index === -1) {
        return false;
      }
      const [record] = document.archivedProjects.splice(index, 1);
      document.projects = [
        { ...record, lastOpenedAt: new Date().toISOString() },
        ...document.projects.filter((entry) => entry.projectId !== projectId),
      ].slice(0, 12);
      await this.writeDocument(document);
      return true;
    };
    return this.enqueue(run);
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(job, job);
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async readDocument(): Promise<RecentProjectsDocument> {
    let parsed: Partial<RecentProjectsDocument>;
    try {
      const raw = await readFile(this.filePath, "utf8");
      parsed = JSON.parse(raw) as Partial<RecentProjectsDocument>;
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === "ENOENT" ||
        error instanceof SyntaxError
      ) {
        // 必须返回拷贝，防止修正逻辑写穿共享的 EMPTY_DOCUMENT 常量。
        return { ...EMPTY_DOCUMENT, projects: [], archivedProjects: [] };
      }
      throw error;
    }
    return {
      version: 1,
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      archivedProjects: Array.isArray(parsed.archivedProjects)
        ? parsed.archivedProjects
        : [],
    };
  }

  private healDocument(document: RecentProjectsDocument): boolean {
    const projects = healEntries(document.projects);
    if (projects.changed) {
      document.projects = projects.entries;
    }
    const archived = healEntries(document.archivedProjects);
    if (archived.changed) {
      document.archivedProjects = archived.entries;
    }
    return projects.changed || archived.changed;
  }

  /** heal 后返回文档；读取路径上的持久化失败只降级为警告，不能让读取本身崩溃。 */
  private async readHealedDocument(): Promise<RecentProjectsDocument> {
    const document = await this.readDocument();
    if (this.healDocument(document)) {
      try {
        await this.writeDocument(document);
      } catch (error) {
        console.warn("Failed to persist healed recent projects:", error);
      }
    }
    return document;
  }

  private async writeDocument(document: RecentProjectsDocument): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await writeFile(tempPath, JSON.stringify(document, null, 2), "utf8");
      await rename(tempPath, this.filePath);
    } finally {
      await rm(tempPath, { force: true }).catch(() => {});
    }
  }
}
