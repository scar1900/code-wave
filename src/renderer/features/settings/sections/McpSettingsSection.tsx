import { useEffect, useRef, useState } from "react";
import { Monitor, Play } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import type { TranslationKey } from "@renderer/i18n/keys";
import type { McpServerAuthState, McpServerEntry, PreviewBrowserStatus } from "@shared/contracts/ipc";
import { SettingsCard, SettingsPanel, SettingsSwitch } from "../SettingsScaffold";

type TranslationFn = (key: TranslationKey, vars?: Record<string, string | number>) => string;

type LoadState =
  | { phase: "loading" }
  | { phase: "ready"; servers: McpServerEntry[] }
  | { phase: "error"; reason: string };

export type BrowserPresetName = "chrome-devtools" | "playwright";

export const BROWSER_PRESETS: ReadonlyArray<{
  name: BrowserPresetName;
  displayNameKey: TranslationKey;
}> = [
  { name: "chrome-devtools", displayNameKey: "settings.mcp.browserPresets.chromeDevtools" },
  { name: "playwright", displayNameKey: "settings.mcp.browserPresets.playwright" },
];

export function resolvePresetInstallState(
  servers: readonly Pick<McpServerEntry, "name">[],
  presetName: BrowserPresetName,
): "installed" | "not-installed" {
  return servers.some((server) => server.name === presetName) ? "installed" : "not-installed";
}

export type McpAuthUi = {
  labelKey: TranslationKey;
  buttonKey: TranslationKey;
};

/** disabled 的服务器不显示授权 UI（授权流程会拒绝已停用的服务器）。 */
export function resolveMcpAuthUi(
  state: McpServerAuthState | undefined,
  enabled: boolean,
  busy: boolean,
): McpAuthUi | null {
  if (!state || !enabled) return null;
  const labelKey =
    state === "expired"
      ? ("settings.mcp.auth.expired" as const)
      : state === "authorized"
        ? ("settings.mcp.auth.authorized" as const)
        : ("settings.mcp.auth.unauthorized" as const);
  return {
    labelKey,
    buttonKey: busy
      ? ("settings.mcp.auth.authorizing" as const)
      : state === "unauthorized"
        ? ("settings.mcp.auth.authorize" as const)
        : ("settings.mcp.auth.reauthorize" as const),
  };
}

function typeBadgeLabel(t: TranslationFn, type: string): string {
  const known = ["stdio", "streamable", "sse", "http"] as const;
  if ((known as readonly string[]).includes(type)) {
    return t(`settings.mcp.typeBadge.${type as (typeof known)[number]}` as const);
  }
  return t("settings.mcp.typeBadge.unknown");
}

function sharedSessionLabel(
  t: TranslationFn,
  status: PreviewBrowserStatus,
  showPort: boolean,
): string {
  switch (status.state) {
    case "not-started":
      return t("settings.mcp.browserPresets.sharedSessionNotStarted");
    case "running":
      return showPort
        ? t("settings.mcp.browserPresets.sharedSessionRunning", { port: status.port })
        : t("settings.mcp.browserPresets.sharedSessionRunningNoPort");
    case "unavailable":
      return t("settings.mcp.browserPresets.sharedSessionUnavailable");
  }
}

export function McpSettingsSection() {
  const t = useT();
  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [dirty, setDirty] = useState(false);
  const [browserStatus, setBrowserStatus] = useState<PreviewBrowserStatus | null>(null);
  const [electronCdpUrl, setElectronCdpUrl] = useState<string | null>(null);
  const [installing, setInstalling] = useState<BrowserPresetName | null>(null);
  const [uvxAvailable, setUvxAvailable] = useState(false);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [authStates, setAuthStates] = useState<Record<string, McpServerAuthState>>({});
  const [authBusy, setAuthBusy] = useState<string | null>(null);
  const [authError, setAuthError] = useState<{ serverName: string; detail: string } | null>(null);
  const [authRuntimeMissing, setAuthRuntimeMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void window.codeWave
      .getMcpServers()
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setState({ phase: "ready", servers: result.servers });
          void refreshAuthStates(result.servers);
        } else {
          setState({ phase: "error", reason: result.reason });
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          phase: "error",
          reason: error instanceof Error ? error.message : String(error),
        });
      });
    void window.codeWave
      .getPreviewBrowserStatus()
      .then((result) => {
        if (result.ok) {
          setBrowserStatus(result.status);
          setElectronCdpUrl(result.electronCdpUrl);
          setUvxAvailable(result.uvxAvailable);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setBrowserStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshAuthStates = async (servers: McpServerEntry[]) => {
    const names = servers.filter((s) => s.type === "http" || s.type === "sse").map((s) => s.name);
    if (names.length === 0) {
      setAuthStates({});
      setAuthRuntimeMissing(false);
      return;
    }
    try {
      const result = await window.codeWave.getMcpAuthStates({ serverNames: names });
      if (result.ok) {
        setAuthStates(result.states);
        setAuthRuntimeMissing(false);
      } else {
        setAuthStates({});
        setAuthRuntimeMissing(true);
      }
    } catch {
      setAuthStates({});
      setAuthRuntimeMissing(true);
    }
  };

  const refreshAuthStatesRef = useRef<() => void>(() => {});
  refreshAuthStatesRef.current = () => {
    if (state.phase === "ready") void refreshAuthStates(state.servers);
  };

  useEffect(() => {
    const unsubscribe = window.codeWave.subscribeRuntimeEvents((envelope) => {
      if (envelope.event.type !== "mcp-auth-status") return;
      const { serverName, state: authEventState } = envelope.event;
      if (
        authEventState === "started" ||
        authEventState === "browser-open" ||
        authEventState === "exchanging"
      ) {
        setAuthBusy(serverName);
        setAuthError(null);
        return;
      }
      setAuthBusy((current) => (current === serverName ? null : current));
      if (authEventState === "error") {
        setAuthError({ serverName, detail: envelope.event.detail ?? "" });
        return;
      }
      refreshAuthStatesRef.current();
    });
    return unsubscribe;
  }, []);

  const onToggle = (name: string) => async (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = event.target.checked;
    if (state.phase !== "ready") return;
    const previous = state.servers;
    const optimistic: McpServerEntry[] = previous.map((s) =>
      s.name === name ? { ...s, enabled: next } : s,
    );
    setState({ phase: "ready", servers: optimistic });
    setDirty(true);
    const result = await window.codeWave.setMcpServerEnabled({
      serverName: name,
      enabled: next,
    });
    if (!result.ok) {
      setState({ phase: "ready", servers: previous });
      setDirty(false);
    }
  };

  const refreshBrowserPresets = async () => {
    const [serversResult, statusResult] = await Promise.all([
      window.codeWave.getMcpServers(),
      window.codeWave.getPreviewBrowserStatus(),
    ]);
    if (serversResult.ok) {
      setState({ phase: "ready", servers: serversResult.servers });
      void refreshAuthStates(serversResult.servers);
    }
    if (statusResult.ok) {
      setBrowserStatus(statusResult.status);
      setElectronCdpUrl(statusResult.electronCdpUrl);
      setUvxAvailable(statusResult.uvxAvailable);
    }
  };

  const onInstallPreset = async (preset: BrowserPresetName) => {
    setInstalling(preset);
    setPresetError(null);
    try {
      const result = await window.codeWave.installPreviewMcpPreset({ preset });
      if (result.ok) {
        await refreshBrowserPresets();
      } else {
        setPresetError(result.reason);
      }
    } catch (error: unknown) {
      setPresetError(error instanceof Error ? error.message : String(error));
    } finally {
      setInstalling(null);
    }
  };

  const onAuthorize = (name: string) => async () => {
    setAuthBusy(name);
    setAuthError(null);
    try {
      const result = await window.codeWave.authorizeMcpServer({ serverName: name });
      if (!result.ok) {
        setAuthBusy(null);
        setAuthError({ serverName: name, detail: result.reason });
      }
      // ok 仅代表流程已启动；终态由 mcp-auth-status 事件驱动
    } catch (error: unknown) {
      setAuthBusy(null);
      setAuthError({ serverName: name, detail: error instanceof Error ? error.message : String(error) });
    }
  };

  const servers = state.phase === "ready" ? state.servers : [];
  const hasInstalledPreset = BROWSER_PRESETS.some(
    (preset) => resolvePresetInstallState(servers, preset.name) === "installed",
  );

  return (
    <SettingsPanel
      title={t("settings.mcp.heading")}
      description={t("settings.mcp.description")}
    >

      <SettingsCard>
        <div className="settings-card-eyebrow">{t("settings.mcp.browserPresets.heading")}</div>

        {browserStatus ? (
          <div className="settings-toggle-row">
            <div className="settings-toggle-copy">
              <div className="settings-toggle-hint">
                {sharedSessionLabel(t, browserStatus, hasInstalledPreset)}
              </div>
            </div>
          </div>
        ) : null}
        {!uvxAvailable ? (
          <div className="settings-toggle-row">
            <div className="settings-toggle-copy">
              <div className="settings-toggle-hint">
                {t("settings.mcp.browserPresets.browserUseBuiltinNoUvx")}
              </div>
            </div>
          </div>
        ) : electronCdpUrl ? (
          <div className="settings-toggle-row">
            <div className="settings-toggle-copy">
              <div className="settings-toggle-hint">
                {t("settings.mcp.browserPresets.browserUseBuiltinReady", {
                  port: new URL(electronCdpUrl).port,
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="settings-toggle-row">
            <div className="settings-toggle-copy">
              <div className="settings-toggle-hint">
                {t("settings.mcp.browserPresets.browserUseBuiltinCdpUnavailable")}
              </div>
            </div>
          </div>
        )}

        {BROWSER_PRESETS.map((preset) => {
          const installed = resolvePresetInstallState(servers, preset.name) === "installed";
          const isInstalling = installing === preset.name;
          const buttonDisabled = installed || installing !== null;
          const PresetIcon =
            preset.name === "chrome-devtools" ? Monitor : Play;
          return (
            <div className="settings-toggle-row settings-preset-row" data-preset-row={preset.name} key={preset.name}>
              <span className="settings-preset-icon" aria-hidden="true">
                <PresetIcon size={15} />
              </span>
              <div className="settings-toggle-copy">
                <div className="settings-toggle-label">{t(preset.displayNameKey)}</div>
                <div className="settings-toggle-hint">
                  {installed
                    ? t("settings.mcp.browserPresets.installed")
                    : isInstalling
                      ? t("settings.mcp.browserPresets.installing")
                      : t("settings.mcp.browserPresets.notInstalled")}
                </div>
              </div>
              <button
                className="settings-btn settings-btn-secondary"
                data-preset={preset.name}
                type="button"
                onClick={() => void onInstallPreset(preset.name)}
                disabled={buttonDisabled}
              >
                {installed
                  ? t("settings.mcp.browserPresets.installed")
                  : isInstalling
                    ? t("settings.mcp.browserPresets.installing")
                    : t("settings.mcp.browserPresets.install")}
              </button>
            </div>
          );
        })}

        {presetError ? (
          <div className="settings-alert settings-alert-error">
            {t("settings.mcp.browserPresets.installFailed")}: {presetError}
          </div>
        ) : null}
      </SettingsCard>

      {dirty ? (
        <div className="settings-alert">{t("settings.mcp.restartHint")}</div>
      ) : null}

      {state.phase === "error" ? (
        <div className="settings-alert settings-alert-error">{t("settings.mcp.failedToLoad")}</div>
      ) : null}

      {state.phase === "ready" && state.servers.length === 0 ? (
        <div className="settings-mcp-empty">
          <p className="settings-mcp-empty-text">{t("settings.mcp.empty")}</p>
          <p className="settings-mcp-empty-hint">{t("settings.mcp.emptyHint")}</p>
        </div>
      ) : null}

      {state.phase === "ready" && state.servers.length > 0 ? (
        <SettingsCard>
          <div className="settings-mcp-list">
            {state.servers.map((server) => (
              <div className="settings-mcp-row" key={server.name}>
                <div className="settings-mcp-meta">
                  <span
                    className={`settings-mcp-status-dot${server.enabled ? " is-on" : ""}`}
                    aria-hidden="true"
                  />
                  <span className="settings-mcp-server-name">{server.name}</span>
                  <span className="settings-mcp-type-badge" data-type={server.type}>
                    {typeBadgeLabel(t, server.type)}
                  </span>
                </div>
                {(() => {
                  const authUi = resolveMcpAuthUi(
                    authStates[server.name],
                    server.enabled,
                    authBusy === server.name,
                  );
                  if (!authUi) return null;
                  return (
                    <div className="settings-mcp-auth" data-auth-state={authStates[server.name]}>
                      <span className="settings-mcp-auth-label">{t(authUi.labelKey)}</span>
                      <button
                        className="settings-btn settings-btn-secondary"
                        type="button"
                        data-mcp-authorize={server.name}
                        disabled={authBusy !== null}
                        onClick={() => void onAuthorize(server.name)()}
                      >
                        {t(authUi.buttonKey)}
                      </button>
                    </div>
                  );
                })()}
                <SettingsSwitch
                  id={`mcp-server-${server.name}`}
                  checked={server.enabled}
                  onChange={onToggle(server.name)}
                />
              </div>
            ))}
          </div>
          {authError ? (
            <div className="settings-alert settings-alert-error" data-mcp-auth-error>
              {t("settings.mcp.auth.failed")}: {authError.detail}
            </div>
          ) : null}
          {authRuntimeMissing && authBusy === null && servers.some((s) => s.type === "http" || s.type === "sse") ? (
            <div className="settings-alert">{t("settings.mcp.auth.runtimeRequired")}</div>
          ) : null}
        </SettingsCard>
      ) : null}
    </SettingsPanel>
  );
}
