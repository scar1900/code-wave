import { useEffect, useState, useCallback } from "react";
import type { ContextCompressionConfig, ProjectMemoryConfig } from "@shared/types/provider";
import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { SettingsCard, SettingsPanel, SettingsSwitch } from "../SettingsScaffold";

const THRESHOLDS = [0.6, 0.7, 0.8] as const;

export function HarnessSettingsSection() {
  const t = useT();
  const projectPath = useChatStore((s) => s.projectPath);
  const [compressionConfig, setCompressionConfig] = useState<ContextCompressionConfig>({
    autoThreshold: 0.8,
  });
  const [memoryConfig, setMemoryConfig] = useState<ProjectMemoryConfig>({ enabled: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!projectPath) {
      setLoading(false);
      return;
    }
    Promise.all([
      window.codeWave.getContextCompressionConfig(projectPath),
      window.codeWave.getProjectMemoryConfig(projectPath),
    ]).then(([compression, memory]) => {
      setCompressionConfig(compression);
      setMemoryConfig(memory);
      setLoading(false);
    });
  }, [projectPath]);

  const saveCompression = useCallback(
    async (next: ContextCompressionConfig) => {
      if (!projectPath) return;
      setSaving(true);
      setCompressionConfig(next);
      await window.codeWave.setContextCompressionConfig(projectPath, next);
      setSaving(false);
    },
    [projectPath],
  );
  const saveMemory = useCallback(
    async (next: ProjectMemoryConfig) => {
      if (!projectPath) return;
      setSaving(true);
      setMemoryConfig(next);
      await window.codeWave.setProjectMemoryConfig(projectPath, next);
      setSaving(false);
    },
    [projectPath],
  );

  if (loading) {
    return (
      <SettingsPanel
        title={t("settings.categories.harness")}
        description={t("settings.contextCompression.panelDescription")}
      >
        <p className="settings-loading-copy">{t("settings.contextCompression.loading")}</p>
      </SettingsPanel>
    );
  }

  if (!projectPath) {
    return (
      <SettingsPanel
        title={t("settings.categories.harness")}
        description={t("settings.contextCompression.panelDescription")}
      >
        <SettingsCard>
          <p className="settings-empty-copy">{t("settings.contextCompression.openProjectHint")}</p>
        </SettingsCard>
      </SettingsPanel>
    );
  }

  return (
    <SettingsPanel
      title={t("settings.categories.harness")}
      description={t("settings.contextCompression.panelDescription")}
    >
      <SettingsCard>
          <div className="settings-radio-row">
            <div className="settings-form-label">
              {t("settings.contextCompression.thresholdLabel")}
            </div>
            <div className="settings-radio-group">
              {THRESHOLDS.map((threshold) => {
                const checked = compressionConfig.autoThreshold === threshold;
                return (
                  <label
                    key={threshold}
                    className="settings-radio-pill"
                    data-active={checked}
                  >
                    <input
                      type="radio"
                      name="context-compression-threshold"
                      value={threshold}
                      checked={checked}
                      disabled={saving}
                      onChange={() => saveCompression({ ...compressionConfig, autoThreshold: threshold })}
                    />
                    <span>
                      {t("settings.contextCompression.thresholdPercent", {
                        value: Math.round(threshold * 100),
                      })}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <p className="settings-card-hint">{t("settings.contextCompression.thresholdHint")}</p>
      </SettingsCard>
      <SettingsCard>
        <div className="settings-toggle-row">
          <div className="settings-toggle-copy">
            <div className="settings-toggle-label">
              {t("settings.contextCompression.cacheEnhancementLabel")}
            </div>
            <div className="settings-toggle-hint">
              {t("settings.contextCompression.cacheEnhancementHint")}
            </div>
          </div>
          <SettingsSwitch
            checked={compressionConfig.appendOnlyContext === true}
            disabled={saving}
            onChange={(event) => saveCompression({ ...compressionConfig, appendOnlyContext: event.target.checked })}
          />
        </div>
      </SettingsCard>
      <SettingsCard>
        <div className="settings-toggle-row">
          <div className="settings-toggle-copy">
            <div className="settings-toggle-label">
              {t("settings.projectMemory.enabledLabel")}
            </div>
            <div className="settings-toggle-hint">
              {t("settings.projectMemory.enabledHint")}
            </div>
          </div>
          <SettingsSwitch
            checked={memoryConfig.enabled}
            disabled={saving}
            onChange={(event) => saveMemory({ ...memoryConfig, enabled: event.target.checked })}
          />
        </div>

        <p className="settings-card-hint">{t("settings.projectMemory.nextSessionHint")}</p>
      </SettingsCard>
    </SettingsPanel>
  );
}
