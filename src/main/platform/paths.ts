import { app } from "electron";
import { join } from "node:path";

export function getAppDataDir(): string {
  return app.getPath("userData");
}

export function getProjectStateFile(): string {
  return join(getAppDataDir(), "project-state.json");
}

export function getRuntimeConfigFile(): string {
  return join(getAppDataDir(), "runtime-config.json");
}

export function getUiPreferencesFile(): string {
  return join(getAppDataDir(), "ui-preferences.json");
}

export function getRecentProjectsFile(): string {
  return join(getAppDataDir(), "recent-projects.json");
}

export function getPermissionRulesFile(): string {
  return join(getAppDataDir(), "permission-rules.json");
}

export function getProjectSessionIndexFile(): string {
  return join(getAppDataDir(), "project-session-index.json");
}

export function getImageCacheDir(): string {
  return join(getAppDataDir(), "temp-image");
}
