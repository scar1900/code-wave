import { session } from "electron";
import { getUiPreferencesFile } from "@main/platform/paths";
import { UiPreferencesFileStore } from "@main/runtime/ui-preferences-file-store";

// 代理流量的旁路目标:本机地址始终直连。
const PROXY_BYPASS_TARGETS = "localhost,127.0.0.1,::1";

// sidecar 子进程环境中需要清除/注入的代理相关环境变量。
// 语义:代理行为只由用户设置决定,不继承外部环境变量。
const PROXY_ENV_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
] as const;

// 延迟构造:app.getPath("userData") 在 whenReady 之前调用不可靠。
let proxyPreferencesStore: UiPreferencesFileStore | null = null;
const getProxyPreferencesStore = (): UiPreferencesFileStore => {
  if (!proxyPreferencesStore) {
    proxyPreferencesStore = new UiPreferencesFileStore(getUiPreferencesFile());
  }
  return proxyPreferencesStore;
};

/**
 * 读取用户代理设置;任何读取失败都安全降级为 null(直连)。
 */
export async function readProxyUrlSetting(): Promise<string | null> {
  try {
    const prefs = await getProxyPreferencesStore().getPreferences();
    const proxyUrl = prefs.proxyUrl;
    return typeof proxyUrl === "string" && proxyUrl !== "" ? proxyUrl : null;
  } catch (error) {
    console.error("[proxy-settings] Failed to read proxy setting", error);
    return null;
  }
}

/**
 * 基于 base 环境构造 sidecar 子进程环境:
 * 先删除所有继承的代理环境变量,再按用户设置注入。
 */
export async function buildSidecarEnv(
  base: NodeJS.ProcessEnv,
): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const key of PROXY_ENV_KEYS) {
    delete env[key];
  }
  const proxyUrl = await readProxyUrlSetting();
  if (proxyUrl) {
    env.HTTP_PROXY = proxyUrl;
    env.HTTPS_PROXY = proxyUrl;
    env.http_proxy = proxyUrl;
    env.https_proxy = proxyUrl;
    env.NO_PROXY = PROXY_BYPASS_TARGETS;
    env.no_proxy = PROXY_BYPASS_TARGETS;
  }
  return env;
}

/**
 * 将用户代理设置应用到渲染层默认 session;失败时降级为直连并记录日志。
 */
export async function applyRendererProxySetting(): Promise<void> {
  try {
    const proxyUrl = await readProxyUrlSetting();
    if (proxyUrl) {
      // http:// 代理:单条 host:port 规则,Chromium 对所有协议用它(HTTP
      // CONNECT 覆盖 https 流量)。https:// 代理(TLS 到代理):需要按协议
      // 显式声明,否则会被当作普通 HTTP 代理连接而失败。
      const hostPort = proxyUrl.replace(/^https?:\/\//i, "");
      const proxyRules = /^https:\/\//i.test(proxyUrl)
        ? `http=https://${hostPort};https=https://${hostPort}`
        : hostPort;
      await session.defaultSession.setProxy({
        mode: "fixed_servers",
        proxyRules,
        proxyBypassRules: PROXY_BYPASS_TARGETS,
      });
    } else {
      await session.defaultSession.setProxy({ mode: "direct" });
    }
  } catch (error) {
    console.error("[proxy-settings] Failed to apply renderer proxy", error);
  }
}
