import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  PermissionCommandClass,
  PermissionDecision,
} from "@shared/contracts/ipc";

export type PermissionRule = {
  projectId: string;
  commandClass: PermissionCommandClass;
  ruleKey: string;
  decision: PermissionDecision;
  updatedAt: string;
};

type PermissionRulesDocument = {
  version: 1;
  rules: PermissionRule[];
};

const EMPTY_DOCUMENT: PermissionRulesDocument = {
  version: 1,
  rules: [],
};

export class PermissionRulesFileStore {
  constructor(private readonly filePath: string) {}

  async getDecision(
    projectId: string,
    ruleKey: string,
  ): Promise<PermissionDecision | null> {
    const document = await this.readDocument();
    const rule = document.rules.find(
      (entry) =>
        entry.projectId === projectId && entry.ruleKey === ruleKey,
    );
    return rule?.decision ?? null;
  }

  async setRule(rule: PermissionRule): Promise<void> {
    const document = await this.readDocument();
    document.rules = [
      rule,
      ...document.rules.filter(
        (entry) =>
          !(
            entry.projectId === rule.projectId &&
            entry.ruleKey === rule.ruleKey
          ),
      ),
    ];
    await this.writeDocument(document);
  }

  private async readDocument(): Promise<PermissionRulesDocument> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PermissionRulesDocument>;
      return {
        version: 1,
        rules: Array.isArray(parsed.rules)
          ? parsed.rules.filter(
              (entry): entry is PermissionRule =>
                !!entry &&
                typeof entry === "object" &&
                typeof (entry as PermissionRule).projectId === "string" &&
                typeof (entry as PermissionRule).commandClass === "string" &&
                typeof (entry as PermissionRule).ruleKey === "string" &&
                typeof (entry as PermissionRule).decision === "string" &&
                typeof (entry as PermissionRule).updatedAt === "string",
            )
          : [],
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

  private async writeDocument(document: PermissionRulesDocument): Promise<void> {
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
