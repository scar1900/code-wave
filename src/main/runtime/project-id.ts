import { createHash } from "node:crypto";
import { resolve } from "node:path";

export function createProjectId(projectPath: string): string {
  return createHash("sha1")
    .update(resolve(projectPath))
    .digest("hex")
    .slice(0, 12);
}
