import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SessionWorkspaceMode } from "@shared/contracts/ipc";
import { nodeProcessRunner } from "@main/platform/process-runner";
import {
  createIsolationRecordsGitExcluder,
  type IsolationRecordsGitExcluder,
} from "./isolation-record-git-ignore";

export interface IsolationRecord {
  taskId: string;
  description: string | null;
  branchName: string;
  nestedPatchCount: number;
  backend: string;
  workspaceMode: SessionWorkspaceMode;
  createdAt: string;
  state: "pending-merge" | "recoverable-error";
  errorReason?: string;
  sessionTitle?: string | null;
}

/** Persists mergeable and recoverable isolation metadata per project. */
export class IsolationSessionRecordStore {
  private exclusion: Promise<void> | null = null;

  constructor(
    private readonly projectPath: string,
    private readonly excludeFromGit: IsolationRecordsGitExcluder = createIsolationRecordsGitExcluder(
      nodeProcessRunner,
    ),
  ) {}
  private writeQueue: Promise<void> = Promise.resolve();


  async loadAll(): Promise<IsolationRecord[]> {
    const path = join(this.projectPath, ".omp", "isolation-records.json");
    if (!existsSync(path)) return [];
    try {
      const raw = await readFile(path, "utf8");
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed as IsolationRecord[] : [];
    } catch {
      return [];
    }
  }
  private async enqueueWrite(operation: () => Promise<void>): Promise<void> {
    const queuedOperation = this.writeQueue.then(operation);
    this.writeQueue = queuedOperation.catch(() => {});
    await queuedOperation;
  }

  private async writeRecords(records: IsolationRecord[]): Promise<void> {
    const path = join(this.projectPath, ".omp", "isolation-records.json");
    await mkdir(dirname(path), { recursive: true });
    const temporaryPath = `${path}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(records, null, 2), "utf8");
    await rename(temporaryPath, path);
    await this.ensureExcludedFromGit();
  }

  /** Runs once per store; the excluder never rejects. */
  private ensureExcludedFromGit(): Promise<void> {
    this.exclusion ??= this.excludeFromGit(this.projectPath);
    return this.exclusion;
  }


  async save(records: IsolationRecord[]): Promise<void> {
    await this.enqueueWrite(() => this.writeRecords(records));
  }

  async addRecord(record: IsolationRecord): Promise<void> {
    await this.enqueueWrite(async () => {
      const records = await this.loadAll();
      records.push(record);
      await this.writeRecords(records);
    });
  }

  async removeRecords(taskIds: string[]): Promise<void> {
    await this.enqueueWrite(async () => {
      const records = await this.loadAll();
      const filtered = records.filter((record) => !taskIds.includes(record.taskId));
      if (filtered.length !== records.length) {
        await this.writeRecords(filtered);
      }
    });
  }
}
