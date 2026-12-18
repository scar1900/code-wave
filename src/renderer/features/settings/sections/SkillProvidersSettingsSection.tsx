import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import {
  EXTERNAL_SKILL_PROVIDER_IDS,
  type ExternalSkillProviderId,
  type ExternalSkillProviderToggles,
} from "@shared/contracts/skill-providers";
import { SettingsCard, SettingsPanel } from "../SettingsScaffold";

type LoadState =
  | { phase: "loading" }
  | { phase: "ready"; toggles: ExternalSkillProviderToggles }
  | { phase: "error"; reason: string };

const SKILL_PROVIDER_HINTS: Partial<Record<ExternalSkillProviderId, string>> = {
  claude: "~/.claude",
  codex: "~/.codex",
  vscode: "GitHub Copilot etc.",
  "claude-plugins": "marketplace",
  agents: "~/.agents",
};

function trimProviderHint(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

export function SkillProvidersSettingsSection() {
  const t = useT();
  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [dirty, setDirty] = useState(false);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void window.codeWave
      .getExternalSkillProviders()
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setState({ phase: "ready", toggles: result.toggles });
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
    return () => {
      cancelled = true;
    };
  }, []);

  const onToggle = (id: ExternalSkillProviderId) => async (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = event.target.checked;
    if (state.phase !== "ready") return;
    const previous = state.toggles;
    const optimistic: ExternalSkillProviderToggles = { ...previous, [id]: next };
    setState({ phase: "ready", toggles: optimistic });
    setDirty(true);
    const result = await window.codeWave.setExternalSkillProviders({
      toggles: { [id]: next },
    });
    if (!result.ok) {
      setState({ phase: "ready", toggles: previous });
      setDirty(false);
    }
  };

  const onRestart = async () => {
    setRestarting(true);
    await window.codeWave.relaunchApp();
  };

  return (
    <SettingsPanel
      title={t("settings.skillProviders.heading")}
      description={t("settings.skillProviders.description")}
    >

      {dirty ? (
        <div className="settings-alert">{t("settings.skillProviders.dirtyHint")}</div>
      ) : null}

      {state.phase === "loading" ? null : null}
      {state.phase === "error" ? (
        <div className="settings-alert settings-alert-error">{t("settings.skillProviders.failedToLoad")}</div>
      ) : null}

      {state.phase === "ready" ? (
        <SettingsCard>
          <div className="settings-check-list">
            {EXTERNAL_SKILL_PROVIDER_IDS.map((id) => (
              <label className="settings-check-row" key={id} htmlFor={`skill-provider-${id}`}>
                <input
                  id={`skill-provider-${id}`}
                  type="checkbox"
                  checked={state.toggles[id]}
                  onChange={onToggle(id)}
                />
                <span className="settings-checkbox" aria-hidden="true">
                  <Check size={13} strokeWidth={3} />
                </span>
                <span className="settings-check-name">
                  {trimProviderHint(t(`settings.skillProviders.providers.${id}` as const))}
                </span>
                {SKILL_PROVIDER_HINTS[id] ? (
                  <span className="settings-check-hint">{SKILL_PROVIDER_HINTS[id]}</span>
                ) : null}
              </label>
            ))}
          </div>
        </SettingsCard>
      ) : null}

      <div className="settings-panel-footer">
        <button
          type="button"
          className="settings-btn settings-btn-primary"
          onClick={onRestart}
          disabled={restarting}
        >
          {restarting
            ? t("settings.skillProviders.restarting")
            : t("settings.skillProviders.restartButton")}
        </button>
      </div>
    </SettingsPanel>
  );
}
