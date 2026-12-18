/**
 * Preload script for the project-inspector Electron smoke test.
 *
 * Calls both inspector IPC handlers and sends the combined result
 * back to the main process via ipcRenderer.send.
 */

import { ipcRenderer } from "electron";
import { IPC_CHANNELS } from "@shared/contracts/ipc";
import type {
  GetProjectGitDiffResult,
  ReadProjectTextFileResult,
} from "@shared/contracts/ipc";

const SMOKE_RESULT_CHANNEL = "smoke:inspector-result";

async function run(): Promise<void> {
  const repoPath = process.env.CODE_WAVE_INSPECTOR_SMOKE_REPO;
  if (!repoPath) {
    ipcRenderer.send(SMOKE_RESULT_CHANNEL, {
      ok: false,
      error: "CODE_WAVE_INSPECTOR_SMOKE_REPO not set",
    });
    return;
  }

  const diffResult: GetProjectGitDiffResult = (await ipcRenderer.invoke(
    IPC_CHANNELS.projectGetGitDiff,
    { projectPath: repoPath },
  )) as GetProjectGitDiffResult;

  const readResult: ReadProjectTextFileResult = (await ipcRenderer.invoke(
    IPC_CHANNELS.projectReadTextFile,
    { projectPath: repoPath, filePath: "README.md" },
  )) as ReadProjectTextFileResult;

  ipcRenderer.send(SMOKE_RESULT_CHANNEL, {
    diff: diffResult,
    read: readResult,
  });
}

void run();
