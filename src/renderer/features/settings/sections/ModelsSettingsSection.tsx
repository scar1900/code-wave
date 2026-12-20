import { useEffect, useMemo, useRef, useState } from "react";
import { List, Plus, RefreshCw, Save, ShieldCheck, X } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "@renderer/features/chat/chat-store";
import type { TranslationKey } from "@renderer/i18n/keys";
import type {
  ConfiguredModelRef,
  ProviderModelOption,
  SupportedProvider,
} from "@shared/types/provider";
import {
  createEmptyModelsForm,
  createModelsFormFromDirectory,
  formatModelOptionLabel,
  getModelsFormError,
  MAX_PARALLEL_SUBAGENT_OPTIONS,
  PROVIDER_TYPE_LABELS,
  resolveProviderDisplayName,
  THINKING_LEVELS,
  toSaveModelDirectoryInput,
  VISIBLE_ROUTE_GROUPS,
  nextActiveModelRefAfterRemoval,
  type ConfiguredModelForm,
  type ModelsFormState,
  type ProviderInstanceForm,
} from "../models-form";
import { SettingsPanel, SettingsSwitch } from "../SettingsScaffold";
import { SettingsSelect, type SettingsSelectOption } from "../SettingsSelect";
import { ProviderModelPickerPopover } from "../ProviderModelPickerPopover";

const DEFAULT_PROVIDER: SupportedProvider = "openai-compatible";

function newProvider(): ProviderInstanceForm {
  return {
    id: crypto.randomUUID(),
    type: DEFAULT_PROVIDER,
    label: "",
    baseUrl: "",
    apiKey: "",
    hasOAuth: false,
    models: [],
  };
}

function newModel(): ConfiguredModelForm {
  return {
    id: crypto.randomUUID(),
    modelName: "",
    modelLabel: "",
    contextSize: "200000",
    defaultThinkingLevel: "medium",
    supportsImage: false,
  };
}

function refKey(ref: ConfiguredModelRef | null | undefined): string {
  return ref ? `${ref.providerId}:${ref.modelId}` : "";
}

type ProviderDiscoveryState = {
  status: "idle" | "loading" | "ready" | "error";
  models: ProviderModelOption[];
  errorDetail?: string;
};

type ProviderOAuthState = {
  phase: "idle" | "loading" | "error";
  errorDetail?: string;
};

function providerModelPickerId(providerId: string, modelId: string): string {
  return `settings-model-picker-${encodeURIComponent(providerId)}-${encodeURIComponent(modelId)}`;
}

export function ModelsSettingsSection({
  addProviderRequestId,
  onAddProviderRequestHandled,
}: {
  addProviderRequestId?: string | null;
  onAddProviderRequestHandled?: (id: string) => void;
} = {}) {
  const [form, setForm] = useState<ModelsFormState>(createEmptyModelsForm());
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const t = useT();
  const [discovery, setDiscovery] = useState<Record<string, ProviderDiscoveryState>>({});
  const [oauthStates, setOauthStates] = useState<Record<string, ProviderOAuthState>>({});
  const [picker, setPicker] = useState<{
    providerId: string;
    modelId: string;
    anchor: HTMLButtonElement;
  } | null>(null);
  const providersRef = useRef(form.providers);
  const generationRef = useRef<Map<string, number>>(new Map());
  const errorTimersRef = useRef<Map<string, number>>(new Map());
  const oauthErrorTimersRef = useRef<Map<string, number>>(new Map());
  const authingProviderIdRef = useRef<string | null>(null);
  const handledRequestIdsRef = useRef<Set<string>>(new Set());
  providersRef.current = form.providers;

  useEffect(() => {
    setIsLoading(true);
    void window.codeWave
      .getModelDirectory()
      .then((directory) => {
        setForm(createModelsFormFromDirectory(directory));
      })
      .catch(() => setErrorKey("settings.models.errors.loadFailed"))
      .finally(() => setIsLoading(false));
  }, []);

  // Handle add-provider request from settings intent
  useEffect(() => {
    if (!addProviderRequestId || isLoading) return;
    if (handledRequestIdsRef.current.has(addProviderRequestId)) return;

    handledRequestIdsRef.current.add(addProviderRequestId);
    const newProv = newProvider();
    setForm((prev) => ({
      ...prev,
      providers: [...prev.providers, newProv],
    }));

    requestAnimationFrame(() => {
      const card = document.querySelector(`[data-provider-id="${newProv.id}"]`);
      if (card) {
        card.scrollIntoView({ block: "center" });
        const aliasInput = card.querySelector<HTMLInputElement>(".settings-provider-alias");
        aliasInput?.focus();
      }
      onAddProviderRequestHandled?.(addProviderRequestId);
    });
  }, [addProviderRequestId, isLoading]);

  // Track provider OAuth authorization progress via runtime events
  // (mirrors marketplace authorizePlugin: op state, error state, subscription).
  useEffect(() => {
    const unsubscribe = window.codeWave.subscribeRuntimeEvents((envelope) => {
      if (envelope.event.type !== "provider-auth-status") return;
      const event = envelope.event;
      if (event.provider !== "openai-codex") return;
      const providerId = authingProviderIdRef.current;
      if (!providerId) return;

      if (event.state === "success") {
        authingProviderIdRef.current = null;
        setOauthStates((prev) => ({ ...prev, [providerId]: { phase: "idle" } }));
        setForm((prev) => ({
          ...prev,
          providers: prev.providers.map((provider) =>
            provider.id === providerId ? { ...provider, hasOAuth: true } : provider,
          ),
        }));
      } else if (event.state === "error") {
        authingProviderIdRef.current = null;
        scheduleOAuthError(providerId, event.detail ?? "Authorization failed");
      }
    });
    return unsubscribe;
  }, []);

  const modelOptions = useMemo(
    () =>
      form.providers.flatMap((provider) =>
        provider.models.map((model) => ({
          ref: { providerId: provider.id, modelId: model.id },
          label: formatModelOptionLabel(
            resolveProviderDisplayName(provider),
            model.modelLabel,
          ),
        })),
      ),
    [form.providers],
  );

  const providerTypeOptions = useMemo<SettingsSelectOption[]>(
    () =>
      Object.entries(PROVIDER_TYPE_LABELS).map(([value, label]) => ({
        value,
        label,
      })),
    [],
  );

  function invalidateProvider(id: string) {
    generationRef.current.set(id, (generationRef.current.get(id) ?? 0) + 1);
    const timer = errorTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      errorTimersRef.current.delete(id);
    }
    setDiscovery((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setPicker((current) => (current?.providerId === id ? null : current));
  }

  useEffect(() => () => {
    for (const providerId of providersRef.current.map((provider) => provider.id)) {
      generationRef.current.set(
        providerId,
        (generationRef.current.get(providerId) ?? 0) + 1,
      );
    }
    for (const timer of errorTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    errorTimersRef.current.clear();
    for (const timer of oauthErrorTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    oauthErrorTimersRef.current.clear();
  }, []);

  function fetchProviderModels(provider: ProviderInstanceForm) {
    if (provider.type === "openai-codex" && !provider.hasOAuth) return;
    const currentStatus = discovery[provider.id]?.status;
    if (currentStatus === "loading" || currentStatus === "ready") return;

    const timer = errorTimersRef.current.get(provider.id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      errorTimersRef.current.delete(provider.id);
    }

    const generation = (generationRef.current.get(provider.id) ?? 0) + 1;
    generationRef.current.set(provider.id, generation);
    setDiscovery((prev) => ({
      ...prev,
      [provider.id]: { status: "loading", models: [] },
    }));

    const isOAuth = provider.type === "openai-codex";
    void window.codeWave
      .listProviderModels({
        providerId: provider.id,
        provider: provider.type,
        apiKey: isOAuth ? undefined : provider.apiKey.trim() || undefined,
        baseUrl: isOAuth ? "" : provider.baseUrl,
      })
      .then((models) => {
        if (
          generationRef.current.get(provider.id) !== generation ||
          !providersRef.current.some((current) => current.id === provider.id)
        ) {
          return;
        }
        setDiscovery((prev) => ({
          ...prev,
          [provider.id]: { status: "ready", models },
        }));
      })
      .catch((error: unknown) => {
        if (
          generationRef.current.get(provider.id) !== generation ||
          !providersRef.current.some((current) => current.id === provider.id)
        ) {
          return;
        }
        setDiscovery((prev) => ({
          ...prev,
          [provider.id]: {
            status: "error",
            models: [],
            errorDetail: error instanceof Error ? error.message : String(error),
          },
        }));
        const errorTimer = window.setTimeout(() => {
          if (
            generationRef.current.get(provider.id) === generation &&
            providersRef.current.some((current) => current.id === provider.id)
          ) {
            setDiscovery((prev) => ({
              ...prev,
              [provider.id]: { status: "idle", models: [] },
            }));
          }
          errorTimersRef.current.delete(provider.id);
        }, 2000);
        errorTimersRef.current.set(provider.id, errorTimer);
      });
  }

  function scheduleOAuthError(providerId: string, detail: string) {
    setOauthStates((prev) => ({
      ...prev,
      [providerId]: { phase: "error", errorDetail: detail },
    }));
    const timer = window.setTimeout(() => {
      setOauthStates((prev) => {
        const current = prev[providerId];
        if (!current || current.phase !== "error") return prev;
        const next = { ...prev };
        delete next[providerId];
        return next;
      });
      oauthErrorTimersRef.current.delete(providerId);
    }, 2500);
    oauthErrorTimersRef.current.set(providerId, timer);
  }

  async function authorizeProvider(provider: ProviderInstanceForm) {
    if (provider.type !== "openai-codex") return;
    const anyLoading = Object.values(oauthStates).some((state) => state.phase === "loading");
    if (anyLoading) return;

    const timer = oauthErrorTimersRef.current.get(provider.id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      oauthErrorTimersRef.current.delete(provider.id);
    }

    authingProviderIdRef.current = provider.id;
    setOauthStates((prev) => ({ ...prev, [provider.id]: { phase: "loading" } }));
    try {
      const result = await window.codeWave.authorizeProviderOAuth({
        provider: "openai-codex",
      });
      if (!result.ok) {
        authingProviderIdRef.current = null;
        scheduleOAuthError(provider.id, result.reason);
      }
      // ok: 等待 provider-auth-status runtime event 的 success/error。
    } catch (error) {
      authingProviderIdRef.current = null;
      scheduleOAuthError(
        provider.id,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  function updateProvider(id: string, patch: Partial<ProviderInstanceForm>) {
    setForm((prev) => ({
      ...prev,
      providers: prev.providers.map((provider) =>
        provider.id === id ? { ...provider, ...patch } : provider,
      ),
    }));
  }

  function removeProvider(id: string) {
    invalidateProvider(id);
    setForm((prev) => {
      const nextProviders = prev.providers.filter((provider) => provider.id !== id);
      const nextActive = nextActiveModelRefAfterRemoval(nextProviders, prev.activeModelRef);
      const nextRouting: ModelsFormState["routingAssignments"] = { default: nextActive };
      for (const [group, ref] of Object.entries(prev.routingAssignments)) {
        if (group !== "default" && ref && ref.providerId !== id) {
          nextRouting[group as keyof typeof nextRouting] = ref;
        }
      }
      return {
        ...prev,
        providers: nextProviders,
        activeModelRef: nextActive,
        routingAssignments: nextRouting,
      };
    });
  }

  function addProvider() {
    setForm((prev) => ({
      ...prev,
      providers: [...prev.providers, newProvider()],
    }));
  }

  function addModel(providerId: string) {
    setForm((prev) => ({
      ...prev,
      providers: prev.providers.map((provider) =>
        provider.id === providerId
          ? { ...provider, models: [...provider.models, newModel()] }
          : provider,
      ),
    }));
  }

  function updateModel(
    providerId: string,
    modelId: string,
    patch: Partial<ConfiguredModelForm>,
  ) {
    setForm((prev) => ({
      ...prev,
      providers: prev.providers.map((provider) =>
        provider.id === providerId
          ? {
              ...provider,
              models: provider.models.map((model) =>
                model.id === modelId ? { ...model, ...patch } : model,
              ),
            }
          : provider,
      ),
    }));
  }

  function removeModel(providerId: string, modelId: string) {
    setForm((prev) => {
      const nextProviders = prev.providers.map((provider) =>
        provider.id === providerId
          ? { ...provider, models: provider.models.filter((model) => model.id !== modelId) }
          : provider,
      );
      const nextActive = nextActiveModelRefAfterRemoval(nextProviders, prev.activeModelRef);
      const nextRouting: ModelsFormState["routingAssignments"] = { default: nextActive };
      for (const [group, ref] of Object.entries(prev.routingAssignments)) {
        if (group === "default") continue;
        if (ref && ref.providerId === providerId && ref.modelId === modelId) continue;
        if (ref) nextRouting[group as keyof typeof nextRouting] = ref;
      }
      return {
        ...prev,
        providers: nextProviders,
        activeModelRef: nextActive,
        routingAssignments: nextRouting,
      };
    });
  }

  function setActiveRef(ref: ConfiguredModelRef | null) {
    setForm((prev) => ({
      ...prev,
      activeModelRef: ref,
      routingAssignments: { ...prev.routingAssignments, default: ref },
    }));
  }

  function setRouteAssignment(group: string, ref: ConfiguredModelRef | null) {
    setForm((prev) => ({
      ...prev,
      routingAssignments: { ...prev.routingAssignments, [group]: ref },
    }));
  }

  function setMainAgentOrchestrator(enabled: boolean) {
    setForm((prev) => ({
      ...prev,
      mainAgentOrchestrator: enabled,
    }));
  }

  function setMaxParallelSubagents(value: number) {
    setForm((prev) => ({
      ...prev,
      maxParallelSubagents: value,
    }));
  }

  async function handleSave() {
    const error = getModelsFormError(form);
    if (error) {
      setErrorKey(error);
      return;
    }

    setIsSaving(true);
    setErrorKey(null);
    try {
      const result = await window.codeWave.saveModelDirectory(toSaveModelDirectoryInput(form));
      if (!result.ok) {
        setErrorKey("settings.models.errors.saveFailed");
        return;
      }

      const status = await window.codeWave.getAppStatus();
      if (status.projectId && status.activeProjectPath) {
        await window.codeWave.initializeRuntime({
          projectPath: status.activeProjectPath,
          projectId: status.projectId,
        });
      }
      useChatStore.getState().incrementModelDirectoryVersion();
    } catch {
      setErrorKey("settings.models.errors.saveFailed");
    } finally {
      setIsSaving(false);
    }
  }

  const pickerProvider = picker
    ? form.providers.find((provider) => provider.id === picker.providerId)
    : undefined;
  const pickerModel = pickerProvider?.models.find((model) => model.id === picker?.modelId);
  const pickerDiscovery = picker ? discovery[picker.providerId] : undefined;


  if (isLoading) {
    return (
      <SettingsPanel
        title={t("settings.categories.models")}
        description={t("settings.models.description")}
      >
        <div className="settings-models-empty">{t("settings.models.loading")}</div>
      </SettingsPanel>
    );
  }

  return (
    <SettingsPanel
      title={t("settings.categories.models")}
      description={t("settings.models.description")}
      actions={(
        <button
          className="settings-btn settings-btn-primary"
          type="button"
          onClick={handleSave}
          disabled={isSaving}
        >
          <Save size={14} />
          {isSaving ? t("settings.models.saving") : t("settings.models.save")}
        </button>
      )}
    >

      {errorKey && (
        <div className="settings-error" role="alert">
          {t(errorKey as TranslationKey)}
        </div>
      )}

      <div className="settings-models-grid">
        <div className="settings-models-col">
          {form.providers.map((provider) => {
            const discoveryState = discovery[provider.id] ?? { status: "idle", models: [] };
            const isOAuthProvider = provider.type === "openai-codex";
            const oauthState = oauthStates[provider.id] ?? { phase: "idle" };
            const oauthLoading = oauthState.phase === "loading";
            const oauthError = oauthState.phase === "error";
            const oauthButtonClass = `settings-provider-fetch settings-provider-oauth${
              oauthLoading
                ? " is-loading"
                : oauthError
                  ? " is-error"
                  : provider.hasOAuth
                    ? " is-authorized"
                    : ""
            }`;
            const oauthButtonText = oauthLoading
              ? provider.hasOAuth
                ? t("settings.models.oauthReauthorizing")
                : t("settings.models.oauthAuthorizing")
              : oauthError
                ? t("settings.models.oauthFailed")
                : provider.hasOAuth
                  ? t("settings.models.oauthReauthorize")
                  : t("settings.models.oauthAuthorize");
            const oauthButtonTitle = oauthLoading
              ? oauthButtonText
              : provider.hasOAuth
                ? t("settings.models.oauthAuthorized")
                : t("settings.models.oauthAuthorize");

            const oauthRequired = isOAuthProvider && !provider.hasOAuth;
            const fetchButtonClass = oauthRequired
              ? "settings-provider-fetch is-error"
              : `settings-provider-fetch${
                  discoveryState.status === "loading"
                    ? " is-loading"
                    : discoveryState.status === "ready"
                      ? " has-data"
                      : discoveryState.status === "error"
                        ? " is-error"
                        : ""
                }`;
            const fetchButtonText = oauthRequired
              ? t("settings.models.oauthRequired")
              : discoveryState.status === "loading"
                ? t("settings.models.fetching")
                : discoveryState.status === "error"
                  ? t("settings.models.fetchFailed")
                  : t("settings.models.autoFetch");
            const fetchButtonTitle =
              discoveryState.status === "error"
                ? (discoveryState.errorDetail ?? t("settings.models.fetchFailed"))
                : fetchButtonText;

            return (
            <div
              key={provider.id}
              data-provider-id={provider.id}
              className={`settings-provider-card${
                discoveryState.status === "ready" ? " has-fetched-models" : ""
              }`}
            >
              <div className="settings-provider-head">
                <input
                  className={`settings-provider-alias${
                    isOAuthProvider ? " settings-provider-alias-with-oauth" : ""
                  }`}
                  type="text"
                  value={provider.label}
                  onChange={(event) => updateProvider(provider.id, { label: event.target.value })}
                  placeholder={t("settings.models.providerLabelPlaceholder")}
                />
                <div className="settings-provider-head-actions">
                {isOAuthProvider && (
                  <button
                    type="button"
                    className={oauthButtonClass}
                    disabled={oauthLoading}
                    onClick={() => void authorizeProvider(provider)}
                    title={oauthButtonTitle}
                    aria-label={oauthButtonTitle}
                  >
                    <ShieldCheck size={12} />
                    <span aria-live="polite">{oauthButtonText}</span>
                  </button>
                )}
                <SettingsSelect
                  shellClassName="settings-provider-type-shell"
                  triggerClassName="settings-provider-type-trigger"
                  value={provider.type}
                  options={providerTypeOptions}
                  ariaLabel={t("settings.models.providerType")}
                  onChange={(nextValue) => {
                    const newType = nextValue as SupportedProvider;
                    const patch: Partial<ProviderInstanceForm> = { type: newType };
                    if (newType === "openai-codex") {
                      // OAuth 供应商：无 Base URL / API key，固定为空。
                      patch.baseUrl = "";
                      patch.apiKey = "";
                    } else if (newType === "google") {
                      patch.baseUrl = "https://generativelanguage.googleapis.com/v1beta";
                    } else if (newType === "opencode-go") {
                      patch.baseUrl = "https://opencode.ai/zen/go/v1";
                    } else if (newType === "alibaba-coding-plan") {
                      patch.baseUrl = "https://coding-intl.dashscope.aliyuncs.com/v1";
                    } else if (newType === "deepseek") {
                      patch.baseUrl = "https://api.deepseek.com";
                    } else if (newType === "kimi-code") {
                      patch.baseUrl = "https://api.kimi.com/coding/v1";
                    } else if (newType === "minimax-code-cn") {
                      patch.baseUrl = "https://api.minimaxi.com/v1";
                    } else if (newType === "xiaomi-token-plan-cn") {
                      patch.baseUrl = "https://token-plan-cn.xiaomimimo.com/v1";
                    } else if (newType === "zhipu-coding-plan") {
                      patch.baseUrl = "https://open.bigmodel.cn/api/coding/paas/v4";
                    }
                    invalidateProvider(provider.id);
                    updateProvider(provider.id, patch);
                  }}
                  menuAlign="right"
                />
                <button
                  type="button"
                  className={fetchButtonClass}
                  disabled={discoveryState.status === "loading" || oauthLoading}
                  onClick={() => {
                    if (oauthRequired) {
                      void authorizeProvider(provider);
                    } else {
                      void fetchProviderModels(provider);
                    }
                  }}
                  title={fetchButtonTitle}
                  aria-label={fetchButtonText}
                >
                  <RefreshCw size={12} />
                  <span aria-live="polite">{fetchButtonText}</span>
                </button>
                <button
                  className="settings-provider-card-delete"
                  type="button"
                  onClick={() => removeProvider(provider.id)}
                  aria-label={t("settings.models.removeProvider")}
                  title={t("settings.models.removeProvider")}
                >
                  <X size={13} />
                </button>
                </div>
              </div>

              <div className="settings-provider-body">
                {!isOAuthProvider && (
                <div className="settings-provider-fields">
                <label className="settings-field">
                  <span className="settings-field-label">{t("settings.models.baseUrl")}</span>
                  <input
                    className="settings-input settings-input-mono"
                    type="text"
                    value={provider.baseUrl}
                    onChange={(event) => {
                      invalidateProvider(provider.id);
                      updateProvider(provider.id, { baseUrl: event.target.value });
                    }}
                    placeholder="https://api.example.com/v1"
                  />
                </label>
                <label className="settings-field">
                  <span className="settings-field-label">{t("settings.models.apiKey")}</span>
                  <input
                    className="settings-input settings-input-mono"
                    type="password"
                    value={provider.apiKey}
                    onChange={(event) => {
                      invalidateProvider(provider.id);
                      updateProvider(provider.id, { apiKey: event.target.value });
                    }}
                    placeholder={t("settings.models.apiKeyPlaceholder")}
                  />
                </label>
              </div>
                )}

              <div className="settings-model-table">
                {provider.models.map((model) => (
                  <div key={model.id} className="settings-model-row">
                    <input
                      className="settings-model-input"
                      type="text"
                      value={model.modelLabel}
                      onChange={(event) =>
                        updateModel(provider.id, model.id, { modelLabel: event.target.value })
                      }
                      placeholder={t("settings.models.modelLabelPlaceholder")}
                    />
                    <input
                      className="settings-model-input"
                      type="text"
                      value={model.modelName}
                      onChange={(event) =>
                        updateModel(provider.id, model.id, { modelName: event.target.value })
                      }
                      placeholder={t("settings.models.modelNamePlaceholder")}
                    />
                    <input
                      className="settings-model-input settings-model-context"
                      type="text"
                      inputMode="numeric"
                      value={model.contextSize}
                      onChange={(event) =>
                        updateModel(provider.id, model.id, { contextSize: event.target.value })
                      }
                      placeholder={t("settings.models.contextSizePlaceholder")}
                    />
                    <SettingsSelect
                      shellClassName="settings-model-select-shell"
                      triggerClassName="settings-model-select-trigger"
                      value={model.defaultThinkingLevel}
                      options={THINKING_LEVELS.map((level) => ({
                        value: level,
                        label: t(`settings.models.thinkingLevels.${level}`),
                      }))}
                      ariaLabel={t("settings.models.defaultThinkingLevelLabel")}
                      onChange={(value) =>
                        updateModel(provider.id, model.id, {
                          defaultThinkingLevel: value as ConfiguredModelForm["defaultThinkingLevel"],
                        })
                      }
                    />
                    <label className="image-toggle-label settings-model-vision-toggle">
                      <input
                        type="checkbox"
                        checked={model.supportsImage === true}
                        onChange={(event) =>
                          updateModel(provider.id, model.id, { supportsImage: event.target.checked })
                        }
                      />
                      <span>{t("settings.models.supportsImage")}</span>
                    </label>
                    <button
                      className={`settings-model-active-toggle ${
                        refKey(form.activeModelRef) === refKey({ providerId: provider.id, modelId: model.id })
                          ? "is-active"
                          : ""
                      }`}
                      type="button"
                      onClick={() =>
                        setActiveRef({ providerId: provider.id, modelId: model.id })
                      }
                      aria-label={t("settings.models.setActiveModel")}
                    >
                      <span className="settings-model-active-dot" />
                      {t("settings.models.active")}
                    </button>
                    <button
                      type="button"
                      className={`settings-model-fetch${
                        picker?.providerId === provider.id && picker?.modelId === model.id
                          ? " is-open"
                          : ""
                      }`}
                      aria-haspopup="dialog"
                      aria-expanded={picker?.providerId === provider.id && picker?.modelId === model.id}
                      aria-controls={providerModelPickerId(provider.id, model.id)}
                      aria-label={t("settings.models.chooseFetchedModel")}
                      title={t("settings.models.chooseFetchedModel")}
                      onClick={(event) => {
                        const anchor = event.currentTarget;
                        setPicker((current) =>
                          current?.providerId === provider.id && current.modelId === model.id
                            ? null
                            : {
                                providerId: provider.id,
                                modelId: model.id,
                                anchor,
                              },
                        );
                      }}
                    >
                      <List size={12} />
                    </button>
                    <button
                      className="settings-model-remove"
                      type="button"
                      onClick={() => removeModel(provider.id, model.id)}
                      aria-label={t("settings.models.removeModel")}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
                <button
                  className="settings-add-model"
                  type="button"
                  onClick={() => addModel(provider.id)}
                >
                  <Plus size={12} />
                  {t("settings.models.addModel")}
                </button>
              </div>
              </div>
            </div>
            );
          })}

          <button
            className="settings-btn settings-btn-secondary settings-add-provider"
            type="button"
            onClick={addProvider}
          >
            <Plus size={14} />
            {t("settings.models.addProvider")}
          </button>
        </div>

        <div className="settings-route-panel">
          <h2 className="settings-route-heading">{t("settings.models.routingTitle")}</h2>
          <div className="settings-route-grid">
            {VISIBLE_ROUTE_GROUPS.map((group) => {
              const currentRef =
                group === "default" ? form.activeModelRef : form.routingAssignments[group];
              return (
                <div key={group} className="settings-route-row">
                  <span className="settings-route-name">
                    {t(`settings.models.routeGroups.${group}`)}
                  </span>
                  <SettingsSelect
                    shellClassName="settings-route-select-shell"
                    triggerClassName="settings-route-select-trigger"
                    value={refKey(currentRef)}
                    options={[
                      {
                        value: "",
                        label:
                          group === "default"
                            ? t("settings.models.defaultRoutePlaceholder")
                            : t("settings.models.routeUnassigned"),
                      },
                      ...modelOptions.map((option) => ({
                        value: refKey(option.ref),
                        label: option.label,
                      })),
                    ]}
                    ariaLabel={t(`settings.models.routeGroups.${group}`)}
                    onChange={(value) => {
                      const ref = modelOptions.find((option) => refKey(option.ref) === value)?.ref ?? null;
                      if (group === "default") {
                        setActiveRef(ref);
                      } else {
                        setRouteAssignment(group, ref);
                      }
                    }}
                    disabled={modelOptions.length === 0}
                  />
                </div>
              );
            })}
          </div>
          <div className="settings-route-divider" />
          <div className="settings-orchestrator">
            <div className="settings-toggle-row settings-toggle-row-compact">
              <div className="settings-toggle-copy">
                <div className="settings-toggle-label">{t("settings.models.orchestratorToggle")}</div>
                <div className="settings-toggle-hint">{t("settings.models.orchestratorHint")}</div>
              </div>
              <SettingsSwitch
                checked={form.mainAgentOrchestrator}
                onChange={(event) => setMainAgentOrchestrator(event.target.checked)}
              />
            </div>
            <div className="settings-toggle-row settings-toggle-row-compact">
              <div className="settings-toggle-copy">
                <div className="settings-toggle-label">
                  {t("settings.models.maxParallelSubagentsLabel")}
                </div>
                <div className="settings-toggle-hint">
                  {t("settings.models.maxParallelSubagentsHint")}
                </div>
              </div>
              <SettingsSelect
                value={String(form.maxParallelSubagents)}
                options={MAX_PARALLEL_SUBAGENT_OPTIONS.map((count) => ({
                  value: String(count),
                  label: t("settings.models.maxParallelSubagentsOption", {
                    count,
                  }),
                }))}
                ariaLabel={t("settings.models.maxParallelSubagentsLabel")}
                onChange={(value) => setMaxParallelSubagents(Number.parseInt(value, 10))}
                menuAlign="right"
              />
            </div>
          </div>
        </div>
      </div>
      {picker && pickerProvider && pickerModel && pickerDiscovery?.status === "ready" && (
        <ProviderModelPickerPopover
          id={providerModelPickerId(picker.providerId, picker.modelId)}
          anchor={picker.anchor}
          providerLabel={resolveProviderDisplayName(pickerProvider)}
          providerTypeLabel={PROVIDER_TYPE_LABELS[pickerProvider.type]}
          models={pickerDiscovery.models}
          currentModelId={pickerModel.modelName}
          usedModelIds={new Set(
            pickerProvider.models
              .filter((model) => model.id !== picker.modelId)
              .map((model) => model.modelName),
          )}
          onSelect={(option) => {
            updateModel(picker.providerId, picker.modelId, {
              modelLabel: option.id,
              modelName: option.id,
              contextSize: String(option.contextSize),
              supportsImage: option.supportsImage === true,
              api: option.api,
              maxTokens: option.maxTokens,
            });
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </SettingsPanel>
  );
}
