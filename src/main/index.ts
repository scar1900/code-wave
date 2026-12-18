import { app, BrowserWindow, ipcMain } from "electron";
import { registerIpc } from "@main/ipc/register-ipc";
import { registerWebPreviewIpc } from "@main/ipc/register-web-preview-ipc";
import { MacOsKeychainStore } from "@main/platform/credentials/macos-keychain-store";
import { nodeProcessRunner } from "@main/platform/process-runner";
import { applyRendererProxySetting } from "@main/platform/proxy-settings";
import {
  getPermissionRulesFile,
  getProjectSessionIndexFile,
  getRecentProjectsFile,
  getRuntimeConfigFile,
  getUiPreferencesFile,
} from "@main/platform/paths";
import { SessionRuntimeRegistry } from "@main/runtime/session-runtime-registry";
import { WriteLockManager } from "@main/runtime/write-lock-manager";
import { GitBranchReader } from "@main/runtime/git-branch-reader";
import { ProjectGitDiffReader } from "@main/runtime/project-git-diff-reader";
import { ProjectTextFileReader } from "@main/runtime/project-text-file-reader";
import { MarketWorkerAdapter } from "@main/runtime/market-worker-adapter";
import { PermissionRulesFileStore } from "@main/runtime/permission-rules-file-store";
import { ProjectSessionCatalog } from "@main/runtime/project-session-catalog";
import { ProjectSessionIndexStore } from "@main/runtime/project-session-index-store";
import { IsolationSessionRecordStore } from "@main/runtime/isolation-session-record-store";
import { SessionIsolationManager } from "@main/runtime/session-isolation-manager";
import { createIsolationPreflight } from "@main/runtime/isolation-preflight";
import { ProviderManager } from "@main/runtime/provider-manager";
import { hasOAuthCredential } from "@main/runtime/provider-oauth-status";
import { RecentProjectsFileStore } from "@main/runtime/recent-projects-file-store";
import { RuntimeConfigStore } from "@main/runtime/runtime-config-store";
import { UiPreferencesFileStore } from "@main/runtime/ui-preferences-file-store";
import { createMainWindow } from "@main/windows/create-main-window";
import { createPreviewWindow } from "@main/windows/create-preview-window";
import { CodewaveMcpStore } from "@main/runtime/codewave-mcp-store";
import {
  ELECTRON_REMOTE_DEBUGGING_PORT_DEFAULT,
  PreviewBrowserManager,
} from "@main/runtime/preview-browser-manager";
import { writeBrowserUseProfileConfig } from "@main/runtime/browser-use-profile-config";
import { join } from "node:path";
import os from "node:os";

// Packaged launches (and terminals that close mid-run) leave stdout/stderr
// backed by a broken pipe. Without a listener, the next console.* write throws
// EPIPE as an uncaught exception and kills the main process.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
  });
}

const uiPreferencesStore = new UiPreferencesFileStore(getUiPreferencesFile());
const marketWorkerAdapter = new MarketWorkerAdapter();
const gitBranchReader = new GitBranchReader(nodeProcessRunner);
const projectGitDiffReader = new ProjectGitDiffReader(nodeProcessRunner);
const projectTextFileReader = new ProjectTextFileReader();
const runtimeConfigStore = new RuntimeConfigStore(getRuntimeConfigFile());
const providerManager = new ProviderManager(
  runtimeConfigStore,
  new MacOsKeychainStore(nodeProcessRunner),
);

const recentProjectsStore = new RecentProjectsFileStore(getRecentProjectsFile());
const permissionRulesStore = new PermissionRulesFileStore(getPermissionRulesFile());
const projectSessionIndexStore = new ProjectSessionIndexStore(
  getProjectSessionIndexFile(),
);
const projectSessionCatalog = new ProjectSessionCatalog();
const isolationManager = new SessionIsolationManager();
const isolationRecordStores = new Map<string, IsolationSessionRecordStore>();
const getIsolationRecordStore = (projectPath: string): IsolationSessionRecordStore => {
  let store = isolationRecordStores.get(projectPath);
  if (!store) {
    store = new IsolationSessionRecordStore(projectPath);
    isolationRecordStores.set(projectPath, store);
  }
  return store;
};
const runtimeRegistry = new SessionRuntimeRegistry({
  projectSessionCatalog,
  isolationManager,
  isolationRecordStoreFactory: getIsolationRecordStore,
  isolationPreflight: createIsolationPreflight(nodeProcessRunner),
});
const writeLockManager = new WriteLockManager();

const codewaveMcpStore = new CodewaveMcpStore(
  join(os.homedir(), ".codewave", "mcp.json"),
);
/**
 * CDP endpoint exposed for the built-in browser pipeline. The remote-debugging
 * switch is appended unconditionally at startup, so this is probed on every
 * launch; stays null whenever the port is unreachable.
 */
let electronCdpUrl: string | null = null;
/** Read by the preview-browser IPC layer when serving `previewBrowserGetStatus`. */
export const getElectronCdpUrl = (): string | null => electronCdpUrl;

/**
 * Port appended by `appendRemoteDebuggingSwitch`, if any. Electron offers no
 * typed getter for a single switch value, so this records what we appended.
 */
let remoteDebuggingPortValue: number | null = null;

/**
 * Appends Electron's remote-debugging switch unconditionally: the built-in
 * browser pipeline is always on, so the CDP endpoint must be exposed without
 * any preset being installed, and an externally supplied
 * `--remote-debugging-port` must not be required to enable it. The fixed port
 * can be overridden via CODEWAVE_REMOTE_DEBUGGING_PORT.
 */
const appendRemoteDebuggingSwitch = (): void => {
  const portValue =
    process.env.CODEWAVE_REMOTE_DEBUGGING_PORT ??
    String(ELECTRON_REMOTE_DEBUGGING_PORT_DEFAULT);
  const port = Number.parseInt(portValue, 10);
  if (!Number.isFinite(port)) return;
  app.commandLine.appendSwitch("remote-debugging-port", portValue);
  remoteDebuggingPortValue = port;
};
appendRemoteDebuggingSwitch();

/**
 * Probe `http://127.0.0.1:<port>/json/version`; on success remember the CDP
 * URL and publish it to the managed browser-use profile config so browser-use
 * attaches to this Electron instance. Best-effort: any failure leaves
 * `electronCdpUrl` null.
 */
const probeElectronCdpEndpoint = async (): Promise<void> => {
  const port = remoteDebuggingPortValue;
  if (port === null) return;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return;
    const cdpUrl = `http://127.0.0.1:${port}`;
    await writeBrowserUseProfileConfig(
      join(app.getPath("userData"), "browseruse-config"),
      cdpUrl,
    );
    electronCdpUrl = cdpUrl;
  } catch (error) {
    console.error("[main] browser-use CDP probe failed:", error);
  }
};

const previewBrowserManager = new PreviewBrowserManager({
  userDataDir: app.getPath("userData"),
  previewWindowFactory: createPreviewWindow,
});

let runtimeDisposal: Promise<void> | null = null;

const disposeAllRuntimes = (): Promise<void> => {
  if (runtimeDisposal) return runtimeDisposal;
  const disposal = runtimeRegistry.disposeAll();
  runtimeDisposal = disposal;
  void disposal.then(
    () => {
      if (runtimeDisposal === disposal) runtimeDisposal = null;
    },
    () => {
      if (runtimeDisposal === disposal) runtimeDisposal = null;
    },
  );
  return disposal;
};

app.whenReady().then(() => {
  void probeElectronCdpEndpoint();
  // 预热 uvx 缓存:与内置 browser-use MCP 完全相同的解析路径,
  // 把 browser-use[cli] 提前拉进 uv 缓存,使会话首次连接从数十秒降到数秒。
  setTimeout(() => {
    void nodeProcessRunner
      .execFile("uvx", ["--from", "browser-use[cli]", "browser-use", "--version"], {
        timeout: 120_000,
      })
      .catch(() => {});
  }, 10_000);
  // Prime durable isolation records for projects the user can reopen after restart.
  void recentProjectsStore.listRecentProjects().then((projects) =>
    Promise.allSettled(
      projects.map(({ projectPath }) => getIsolationRecordStore(projectPath).loadAll()),
    ),
  );
  // 应用用户代理设置到渲染层(不阻塞窗口创建)。
  void applyRendererProxySetting();
  registerIpc({
    runtimeRegistry,
    writeLockManager,
    marketWorkerAdapter,
    providerManager,
    hasOAuthCredential,
    uiPreferencesStore,
    recentProjectsStore,
    permissionRulesStore,
    projectSessionIndexStore,
    projectSessionCatalog,
    gitBranchReader,
    projectGitDiffReader,
    projectTextFileReader,
    codewaveMcpStore,
    runtimeConfigStore,
  });
  registerWebPreviewIpc({
    ipcMain,
    manager: previewBrowserManager,
    codewaveMcpStore,
    getElectronCdpUrl,
    getActiveHandle: () => runtimeRegistry.getActiveHandle(),
    reloadPlugins: async (handle) => {
      const entry = runtimeRegistry.getRuntime(handle);
      if (!entry) return { ok: false, reason: "runtime-not-found" };
      return await entry.adapter.reloadPlugins();
    },
    injectBrowserPaneContext: ({ url }) => {
      const entry = runtimeRegistry.getActiveEntry();
      if (!entry) return;
      void entry.adapter
        .injectContext({
          content: `[Built-in browser] A web page is now open in the right sidebar: ${url}. To read or operate on it, use the built-in browser-use MCP: browser_list_tabs → find the tab whose URL matches → browser_switch_tab → browser_get_state. Never open a new browser or new tab.`,
          source: "builtin-browser",
          sessionFile: "",
          focus: null,
          injectedAt: Date.now(),
        })
        .catch((error) => {
          console.warn("[webPreview] browser pane context inject failed:", error);
        });
    },
  });
  void createMainWindow(uiPreferencesStore, disposeAllRuntimes, () => isQuitting);

  app.on("activate", () => {
    if (process.platform === "darwin" && BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow(uiPreferencesStore, disposeAllRuntimes, () => isQuitting);
    }
  });
});

let isQuitting = false;
app.on("before-quit", (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  void Promise.allSettled([
    disposeAllRuntimes(),
    marketWorkerAdapter.shutdown(),
    previewBrowserManager.dispose(),
  ]).finally(() => {
    app.quit();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
