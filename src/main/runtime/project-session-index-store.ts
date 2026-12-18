import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type ProjectSessionPointer = {
  projectId: string;
  agentId: string;
  lastSessionId: string | null;
  lastSessionFile?: string;
  updatedAt: string;
};

type ProjectSessionIndexDocument = {
  version: 1;
  projects: Record<string, ProjectSessionPointer>;
};

const EMPTY_DOCUMENT: ProjectSessionIndexDocument = {
  version: 1,
  projects: {},
};

export class ProjectSessionIndexStore {
  constructor(private readonly filePath: string) {}

  async getPointer(projectId: string): Promise<ProjectSessionPointer | null> {
    return (await this.readDocument()).projects[projectId] ?? null;
  }

  async setPointer(pointer: ProjectSessionPointer): Promise<void> {
    const document = await this.readDocument();
    document.projects[pointer.projectId] = pointer;
    await this.writeDocument(document);
  }

  private async readDocument(): Promise<ProjectSessionIndexDocument> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<ProjectSessionIndexDocument>;
      return {
        version: 1,
        projects:
          parsed.projects && typeof parsed.projects === "object"
            ? (parsed.projects as Record<string, ProjectSessionPointer>)
            : {},
      };
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === "ENOENT" ||
        error instanceof SyntaxError
      ) {
        return EMPTY_DOCUMENT;
      }
      throw error;
    }
  }

  private async writeDocument(document: ProjectSessionIndexDocument): Promise<void> {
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
