/**
 * Electron smoke test entry point — main process.
 *
 * Creates a hidden BrowserWindow, registers the production inspector IPC
 * helpers, and verifies end-to-end that `project:get-git-diff` and
 * `project:read-text-file` work over the real IPC bridge.
 *
 * Usage (built):
 *   CODE_WAVE_INSPECTOR_SMOKE_REPO=/tmp/smoke-repo \
 *     electron dist-electron/main/project-inspector-electron-smoke.js \
 *     2>/dev/null
 *
 * Output: a single JSON line on stdout.
 */

import { app, BrowserWindow, ipcMain } from "electron";
import { registerProjectInspectorIpc } from "@main/ipc/register-project-inspector-ipc";
import { ProjectGitDiffReader } from "@main/runtime/project-git-diff-reader";
import { ProjectTextFileReader } from "@main/runtime/project-text-file-reader";
import { nodeProcessRunner } from "@main/platform/process-runner";

const SMOKE_RESULT_CHANNEL = "smoke:inspector-result";

const repoPath = process.env.CODE_WAVE_INSPECTOR_SMOKE_REPO;
if (!repoPath) {
  process.stderr.write("CODE_WAVE_INSPECTOR_SMOKE_REPO is required\n");
  process.exit(1);
}

app.whenReady().then(() => {
  const gitDiffReader = new ProjectGitDiffReader(nodeProcessRunner);
  const textFileReader = new ProjectTextFileReader();

  registerProjectInspectorIpc({
    ipcMain,
    projectGitDiffReader: gitDiffReader,
    projectTextFileReader: textFileReader,
  });

  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: `${__dirname}/../../preload/project-inspector-electron-smoke.js`,
    },
  });

  // Listen for the smoke result from the renderer
  ipcMain.once(SMOKE_RESULT_CHANNEL, (_event, result: unknown) => {
    process.stdout.write(JSON.stringify(result) + "\n");
    win.close();
  });

  // Load a minimal page — the preload script does all the work
  void win.loadURL("data:text/html,<html><body></body></html>");
});
