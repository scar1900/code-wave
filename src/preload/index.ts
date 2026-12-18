import { contextBridge, ipcRenderer, webUtils } from "electron";
import {
  IPC_CHANNELS,
  type CodeWaveApi,
  type RuntimeEventEnvelope,
  type WebPreviewEvent,
} from "@shared/contracts/ipc";

// Keep the trusted event in the isolated world only for its synchronous dispatch.
let activePaste: ClipboardEvent | undefined;
window.addEventListener("paste", (event) => {
  if (!event.isTrusted) return;
  activePaste = event;
  setTimeout(() => { if (activePaste === event) activePaste = undefined; }, 0);
}, true);

const api: CodeWaveApi = {
  openProjectDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.projectOpen),
  getAppStatus: () => ipcRenderer.invoke(IPC_CHANNELS.appGetStatus),
  getCurrentGitBranch: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectGetGitBranch, input),
  initializeRuntime: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeInitialize, input),
  startNewSession: () => ipcRenderer.invoke(IPC_CHANNELS.runtimeNewSession),
  sendMessage: (handle, input) => ipcRenderer.invoke(IPC_CHANNELS.chatSendMessage, handle, input),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  getPastedFilePaths: () => {
    if (process.platform !== "darwin" || !activePaste?.eventPhase) return [];
    return ipcRenderer.sendSync(IPC_CHANNELS.attachmentsPastePaths);
  },
  pickAttachments: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.attachmentsPick, input),
  statAttachments: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.attachmentsStat, input),
  getModelDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.modelsGetDirectory),
  saveModelDirectory: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.modelsSaveDirectory, input),
  setActiveModelRef: (handle, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.modelsSetActiveModel, handle, input),
  setPlanModelRef: (handle, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.modelsSetPlanModel, handle, input),
  listProviderModels: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersListModels, input),
  authorizeProviderOAuth: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersAuthorizeOAuth, input),
  listProjectSessions: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.sessionsListProject, input),
  restoreProjectSession: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.sessionsRestore, input),
  readSessionTranscript: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.sessionsReadTranscript, input),
  readSessionTranscriptEvents: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.sessionsReadTranscriptEvents, input),
  renameSession: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.sessionsRename, input),
  injectSession: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.sessionsInject, input),
  readSubagentTranscript: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.readSubagentTranscript, input),
  followUpSubagent: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.followUpSubagent, input),
  getUiPreferences: () => ipcRenderer.invoke(IPC_CHANNELS.uiPreferencesGet),
  setUiPreferences: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.uiPreferencesSet, input),
  openRecentProject: (projectPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectOpenRecent, projectPath),
  getRecentProjects: () =>
    ipcRenderer.invoke(IPC_CHANNELS.projectsRecentList),
  getArchivedProjects: () =>
    ipcRenderer.invoke(IPC_CHANNELS.projectsListArchived),
  archiveRecentProject: (projectPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectsArchive, projectPath),
  unarchiveRecentProject: (projectPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectsUnarchive, projectPath),
  resolveApproval: (handle, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeResolveApproval, handle, input),
  getComposerCatalog: () =>
    ipcRenderer.invoke(IPC_CHANNELS.composerGetCatalog),
  setSessionMode: (handle, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeSetSessionMode, handle, input),
  setSessionGoal: (handle, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeSetSessionGoal, handle, input),
  setSessionLoop: (handle, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeSetSessionLoop, handle, input),
  setApprovalPolicy: (handle, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeSetApprovalPolicy, handle, input),
  abortCurrentTurn: (handle) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeAbortCurrentTurn, handle),
  getExternalSkillProviders: () =>
    ipcRenderer.invoke(IPC_CHANNELS.externalSkillProvidersGet),
  setExternalSkillProviders: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.externalSkillProvidersSet, input),
  listMarketplaces: () => ipcRenderer.invoke(IPC_CHANNELS.marketplaceList),
  listMarketplacePlugins: () =>
    ipcRenderer.invoke(IPC_CHANNELS.marketplaceListPlugins),
  installMarketplacePlugin: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.marketplaceInstallPlugin, input),
  uninstallMarketplacePlugin: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.marketplaceUninstallPlugin, input),
  setMarketplacePluginEnabled: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.marketplaceSetPluginEnabled, input),
  authorizeMarketplacePlugin: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.marketplaceAuthorizePlugin, input),
  addMarketplace: (input) => ipcRenderer.invoke(IPC_CHANNELS.marketplaceAdd, input),
  removeMarketplace: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.marketplaceRemove, input),
  refreshMarketplaces: () =>
    ipcRenderer.invoke(IPC_CHANNELS.marketplaceRefresh),
  reloadPlugins: (handle) => ipcRenderer.invoke(IPC_CHANNELS.runtimeReloadPlugins, handle),
  relaunchApp: () => ipcRenderer.invoke(IPC_CHANNELS.appRelaunch),
  getMcpServers: () => ipcRenderer.invoke(IPC_CHANNELS.mcpGetServers),
  setMcpServerEnabled: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.mcpSetServerEnabled, input),
  getMcpAuthStates: (input) => ipcRenderer.invoke(IPC_CHANNELS.mcpGetAuthStates, input),
  authorizeMcpServer: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.mcpAuthorizeServer, input),
  openExternal: (url: string) => ipcRenderer.invoke(IPC_CHANNELS.shellOpenExternal, url),
  getContextCompressionConfig: (projectPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.contextCompressionGetConfig, projectPath),
  setContextCompressionConfig: (projectPath: string, config) =>
    ipcRenderer.invoke(IPC_CHANNELS.contextCompressionSetConfig, projectPath, config),
  compressContext: (handle) => ipcRenderer.invoke(IPC_CHANNELS.contextCompressionCompress, handle),
  getProjectMemoryConfig: (projectPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectMemoryGetConfig, projectPath),
  setProjectMemoryConfig: (projectPath: string, config) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectMemorySetConfig, projectPath, config),
  getBuiltinSkillToggles: (projectPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.builtinSkillTogglesGet, projectPath),
  setBuiltinSkillToggles: (projectPath: string, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.builtinSkillTogglesSet, projectPath, input),
  generateImage: (input) => ipcRenderer.invoke(IPC_CHANNELS.imagesGenerate, input),
  saveImageAsset: (input) => ipcRenderer.invoke(IPC_CHANNELS.imagesSave, input),
  subscribeRuntimeEvents: (listener) => {
    const wrapped = (
      _event: Electron.IpcRendererEvent,
      runtimeEvent: RuntimeEventEnvelope,
    ) => {
      listener(runtimeEvent);
    };

    ipcRenderer.on(IPC_CHANNELS.runtimeEvent, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.runtimeEvent, wrapped);
    };
  },
  subscribeActiveHandleChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<Parameters<CodeWaveApi['subscribeActiveHandleChanged']>[0]>[0],
    ) => listener(payload);

    ipcRenderer.on(IPC_CHANNELS.runtimeActiveHandleChanged, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.runtimeActiveHandleChanged, handler);
    };
  },
  getProjectGitDiff: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectGetGitDiff, input),
  checkIsFileIgnored: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectCheckIsFileIgnored, input),
  readProjectTextFile: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectReadTextFile, input),
  setActiveRuntime: (handle) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeSetActive, handle),
  listRuntimeStatuses: () =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeListStatuses),
  /** L3: workspace / isolation / merge */
  startNewSessionWithMode: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeNewSessionWithMode, input),
  finalizeRuntime: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.runtimeFinalize, input),
  listPendingIsolationRecords: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.isolationListPending, input),
  mergeIsolationRecords: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.isolationMerge, input),
  listProjectFiles: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectListFiles, input),
  showProjectFileInFinder: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectShowFileInFinder, input),
  injectProjectFile: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.projectInjectFile, input),
  /** Web Preview (右侧扩展栏 HTML/Web 预览 + 共享 Chrome DevTools 会话) */
  openWebPreview: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewOpen, input),
  navigateWebPreview: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewNavigate, input),
  controlWebPreview: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewControl, input),
  setWebPreviewBounds: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewSetBounds, input),
  findInWebPreview: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewFind, input),
  stopFindInWebPreview: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewStopFind, input),
  setWebPreviewActive: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewSetActive, input),
  setWebPreviewFullscreen: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewSetFullscreen, input),
  getWebPreviewDiagnostics: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewGetDiagnostics, input),
  closeWebPreview: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.webPreviewClose, input),
  getPreviewBrowserStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.previewBrowserGetStatus),
  installPreviewMcpPreset: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.previewInstallMcpPreset, input),
  subscribeWebPreviewEvents: (listener) => {
    const wrapped = (
      _event: Electron.IpcRendererEvent,
      webPreviewEvent: WebPreviewEvent,
    ) => {
      listener(webPreviewEvent);
    };

    ipcRenderer.on(IPC_CHANNELS.webPreviewEvent, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.webPreviewEvent, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld("codeWave", api);
contextBridge.exposeInMainWorld("codeWavePlatform", process.platform);
