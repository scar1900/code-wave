import type { IpcMain } from "electron";
import { IPC_CHANNELS } from "@shared/contracts/ipc";
import type { CheckIsFileIgnoredResult, GetProjectGitDiffResult, ReadProjectTextFileResult } from "@shared/contracts/ipc";
import type { ProjectGitDiffReader } from "@main/runtime/project-git-diff-reader";
import type { ProjectTextFileReader } from "@main/runtime/project-text-file-reader";

export function registerProjectInspectorIpc({
  ipcMain,
  projectGitDiffReader,
  projectTextFileReader,
}: {
  ipcMain: IpcMain;
  projectGitDiffReader: ProjectGitDiffReader;
  projectTextFileReader: ProjectTextFileReader;
}): void {
  ipcMain.handle(
    IPC_CHANNELS.projectGetGitDiff,
    async (_event, input): Promise<GetProjectGitDiffResult> => {
      if (!input || typeof input.projectPath !== "string" || input.projectPath.trim().length === 0) {
        return { ok: false, reason: "no-active-project", detail: "Invalid project path" };
      }
      return await projectGitDiffReader.read(input.projectPath);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectReadTextFile,
    async (_event, input): Promise<ReadProjectTextFileResult> => {
      if (!input || typeof input.projectPath !== "string" || typeof input.filePath !== "string" ||
          input.projectPath.trim().length === 0 || input.filePath.trim().length === 0) {
        return { ok: false, reason: "invalid-path", detail: "Invalid input" };
      }
      return await projectTextFileReader.read(input);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectCheckIsFileIgnored,
    async (_event, input): Promise<CheckIsFileIgnoredResult> => {
      if (!input || typeof input.projectPath !== "string" || input.projectPath.trim().length === 0 ||
          typeof input.filePath !== "string" || input.filePath.trim().length === 0) {
        return { ok: false, reason: "no-active-project", detail: "Invalid input" };
      }
      return await projectGitDiffReader.checkIgnore(input.projectPath, input.filePath);
    },
  );
}
