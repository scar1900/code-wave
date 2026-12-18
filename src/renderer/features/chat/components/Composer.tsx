import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import { lookup } from "@renderer/i18n/lookup";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { canSendRuntimeMessage, canAbortRuntimeTurn } from "@renderer/features/chat/runtime-readiness";
import { createSendMessageInput } from "@renderer/features/chat/send-message";
import { THINKING_LEVELS, resolveProviderDisplayName } from "@renderer/features/settings/models-form";
import {
  createEmptySessionModelOverrides,
  resolveSessionModelRef,
  type GlobalModelDirectoryState,
  type SessionModelOverrides,
  type ThinkingLevel,
} from "@shared/types/provider";
import type { SessionListItem } from "@shared/contracts/ipc";
import { attachToComposer } from "../composer-attachments";
import {
  createInitialComposerDraft,
  removeAttachment,
  serializeComposerForSend,
  validateDraftAgainstSessionControls,
  insertSlashToken,
  insertRoleToken,
} from "../composer-state";
import { ComposerInput } from "./ComposerInput";
import { GoalSetterModal } from "./GoalSetterModal";
import { SessionControlsBar } from "./SessionControlsBar";
import { ComposerSendButton } from "./ComposerSendButton";
import { ComposerContextButton } from "./ComposerContextButton";
import { ComposerAttachmentsBar } from "./ComposerAttachmentsBar";
import { ComposerAttachButton } from "./ComposerAttachButton";
import { ComposerSelect } from "./ComposerSelect";
import { CascadingModelPicker } from "./CascadingModelPicker";
import type { ComposerSelectOption } from "./ComposerSelect";
import { ComposerImageToggle } from "./ComposerImageToggle";

const EMPTY_MODEL_OVERRIDES = createEmptySessionModelOverrides();

function useModelPickerState() {
  const modelDirectoryVersion = useChatStore((s) => s.modelDirectoryVersion);
  const primaryMode = useChatStore((s) => s.sessionControls.primaryMode);
  const activeSessionHandle = useChatStore((s) => s.activeSessionHandle);
  const modelOverrides = useChatStore((s) => {
    if (!s.activeSessionHandle) return EMPTY_MODEL_OVERRIDES;
    return (
      s.sessionsById[s.activeSessionHandle]?.modelOverrides ??
      EMPTY_MODEL_OVERRIDES
    );
  });
  const t = useT();
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [selectedModelRef, setSelectedModelRef] = useState<string | null>(null);
  const [directoryCache, setDirectoryCache] =
    useState<GlobalModelDirectoryState | null>(null);
  const buildModelRef = useRef<string | null>(null);
  const prevMode = useRef<"build" | "plan">(primaryMode);

  const resolveSelectedFromDirectory = useCallback(
    (
      directory: GlobalModelDirectoryState,
      currentMode: "build" | "plan",
      overrides: SessionModelOverrides,
    ): { providerId: string; modelRef: string } | null => {
      const effective = resolveSessionModelRef(directory, overrides, currentMode);
      if (effective) {
        return {
          providerId: effective.providerId,
          modelRef: `${effective.providerId}:${effective.modelId}`,
        };
      }
      for (const provider of directory.providers) {
        if (provider.models.length > 0) {
          return {
            providerId: provider.id,
            modelRef: `${provider.id}:${provider.models[0].id}`,
          };
        }
      }
      return null;
    },
    [],
  );

  const refreshDirectory = useCallback(() => {
    void window.codeWave.getModelDirectory().then((directory) => {
      setDirectoryCache(directory);
      // Read the current session's overrides fresh at resolution time so a
      // directory refresh never clobbers an in-flight user selection.
      const store = useChatStore.getState();
      const overrides = store.activeSessionHandle
        ? (store.sessionsById[store.activeSessionHandle]?.modelOverrides ??
          EMPTY_MODEL_OVERRIDES)
        : EMPTY_MODEL_OVERRIDES;
      const resolved = resolveSelectedFromDirectory(
        directory,
        primaryMode,
        overrides,
      );
      if (resolved) {
        setSelectedProviderId(resolved.providerId);
        setSelectedModelRef(resolved.modelRef);
        if (primaryMode === "build") {
          buildModelRef.current = resolved.modelRef;
        }
      }
    });
  }, [primaryMode, resolveSelectedFromDirectory]);

  // React to primaryMode changes
  useEffect(() => {
    if (primaryMode === prevMode.current) return;
    const previousMode = prevMode.current;
    prevMode.current = primaryMode;

    if (!directoryCache) return;

    // Apply the newly selected model's default thinking level to the chat
    // store, mirroring the manual pick path in setSelectedModel.
    const applyThinkingLevelForRef = (ref: string) => {
      const [providerId, modelId] = ref.split(":");
      const provider = directoryCache.providers.find((p) => p.id === providerId);
      const model = provider?.models.find((m) => m.id === modelId);
      if (model) {
        useChatStore.getState().setSelectedThinkingLevel(model.defaultThinkingLevel);
      }
    };

    if (primaryMode === "plan" && previousMode === "build") {
      // Switching to plan: remember build model, switch to plan route model
      buildModelRef.current = selectedModelRef;
      const planAssignment = directoryCache.routing.assignments.plan;
      if (planAssignment) {
        const planKey = `${planAssignment.providerId}:${planAssignment.modelId}`;
        setSelectedProviderId(planAssignment.providerId);
        setSelectedModelRef(planKey);
        applyThinkingLevelForRef(planKey);
      } else {
        // No plan route model: the re-resolve effect below picks the fallback
        // selection; apply that model's default thinking level here too.
        const resolved = resolveSelectedFromDirectory(
          directoryCache,
          "plan",
          modelOverrides,
        );
        if (resolved) {
          applyThinkingLevelForRef(resolved.modelRef);
        }
      }
    } else if (primaryMode === "build" && previousMode === "plan") {
      // Switching back to build: restore remembered build model
      if (buildModelRef.current) {
        const [restoredProviderId] = buildModelRef.current.split(":");
        setSelectedProviderId(restoredProviderId);
        setSelectedModelRef(buildModelRef.current);
        applyThinkingLevelForRef(buildModelRef.current);
      }
    }
  }, [
    primaryMode,
    directoryCache,
    selectedModelRef,
    modelOverrides,
    resolveSelectedFromDirectory,
  ]);

  // Keep the remembered build-mode model in sync with the session's build
  // override (or the global default when no override is set).
  useEffect(() => {
    if (modelOverrides.build) {
      buildModelRef.current = `${modelOverrides.build.providerId}:${modelOverrides.build.modelId}`;
    } else if (directoryCache?.activeModelRef) {
      buildModelRef.current = `${directoryCache.activeModelRef.providerId}:${directoryCache.activeModelRef.modelId}`;
    }
  }, [activeSessionHandle, modelOverrides.build, directoryCache?.activeModelRef]);

  // Re-resolve the picker selection when the active session or its overrides
  // change. Defined after the primaryMode-switch effect so a build→plan flip
  // remembers the build model before the plan selection is applied.
  useEffect(() => {
    if (!directoryCache) return;
    const resolved = resolveSelectedFromDirectory(
      directoryCache,
      primaryMode,
      modelOverrides,
    );
    if (resolved) {
      setSelectedProviderId(resolved.providerId);
      setSelectedModelRef(resolved.modelRef);
      if (primaryMode === "build") {
        buildModelRef.current = resolved.modelRef;
      }
    }
  }, [directoryCache, primaryMode, modelOverrides, resolveSelectedFromDirectory]);

  useEffect(() => {
    refreshDirectory();
    window.addEventListener("focus", refreshDirectory);
    return () => window.removeEventListener("focus", refreshDirectory);
  }, [refreshDirectory, modelDirectoryVersion]);

  const providerOptions: ComposerSelectOption[] = useMemo(() => {
    if (!directoryCache) return [];
    const opts: ComposerSelectOption[] = directoryCache.providers.map((provider) => ({
      value: provider.id,
      label: resolveProviderDisplayName(provider),
    }));
    opts.push({
      value: "__add-provider__",
      label: t("chat.composer.modelPicker.addProvider"),
      icon: Plus,
      separatorBefore: true,
      kind: "action",
    });
    return opts;
  }, [directoryCache, t]);

  const modelOptionsByProvider: Record<string, ComposerSelectOption[]> = useMemo(() => {
    if (!directoryCache) return {};
    const map: Record<string, ComposerSelectOption[]> = {};
    for (const provider of directoryCache.providers) {
      map[provider.id] = provider.models.map((model) => ({
        value: `${provider.id}:${model.id}`,
        label: model.modelLabel,
      }));
    }
    return map;
  }, [directoryCache]);

  const setSelectedModel = useCallback(
    async (ref: string) => {
      const [providerId, modelId] = ref.split(":");
      const prevProvider = selectedProviderId;
      const prevModel = selectedModelRef;
      const prevThinking = useChatStore.getState().selectedThinkingLevel;
      const prevBuild = buildModelRef.current;
      const prevOverride = useChatStore.getState().modelOverrides;

      // Optimistic update
      setSelectedProviderId(providerId);
      setSelectedModelRef(ref);
      if (primaryMode === "build") {
        buildModelRef.current = ref;
      }

      const provider = directoryCache?.providers.find((p) => p.id === providerId);
      const model = provider?.models.find((m) => m.id === modelId);
      if (model) {
        useChatStore.getState().setSelectedThinkingLevel(model.defaultThinkingLevel);
      }

      const handle = useChatStore.getState().activeSessionHandle;
      if (!handle) {
        useChatStore
          .getState()
          .setComposerCatalogError(t("chat.composer.modelPicker.switchFailed"));
        return;
      }

      try {
        const modelRef = { providerId, modelId };
        const result =
          primaryMode === "plan"
            ? await window.codeWave.setPlanModelRef(handle, {
                planModelRef: modelRef,
              })
            : await window.codeWave.setActiveModelRef(handle, {
                activeModelRef: modelRef,
              });
        if (!result.ok) {
          throw new Error(result.reason);
        }
        // Persist the choice into the session's model overrides so the picker
        // and thinking-level resolution stay stable across session switches.
        useChatStore.getState().setSessionModelOverride(primaryMode, modelRef);
      } catch (error) {
        // Rollback optimistic update
        setSelectedProviderId(prevProvider);
        setSelectedModelRef(prevModel);
        useChatStore.getState().setSelectedThinkingLevel(prevThinking);
        if (primaryMode === "build") {
          buildModelRef.current = prevBuild;
        }
        // Restore the session override the failed pick would have replaced.
        useChatStore
          .getState()
          .setSessionModelOverride(primaryMode, prevOverride[primaryMode]);
        useChatStore
          .getState()
          .setComposerCatalogError(
            error instanceof Error
              ? error.message
              : t("chat.composer.modelPicker.switchFailed"),
          );
      }
    },
    [selectedProviderId, selectedModelRef, directoryCache, primaryMode, t],
  );
  return {
    selectedProviderId,
    selectedModelRef,
    modelOptionsByProvider,
    providerOptions,
    setSelectedModel,
    primaryMode,
    directoryCache,
  };
}

export function Composer() {
  const t = useT();
  const composerDraft = useChatStore((s) => s.composerDraft);
  const composerCatalog = useChatStore((s) => s.composerCatalog);
  const sessionControls = useChatStore((s) => s.sessionControls);
  const appPhase = useChatStore((s) => s.appPhase);
  const projectPath = useChatStore((s) => s.projectPath);
  const modelDirectoryConfigured = useChatStore((s) => s.modelDirectoryConfigured);
  const selectedThinkingLevel = useChatStore((s) => s.selectedThinkingLevel);
  const setComposerDraft = useChatStore((s) => s.setComposerDraft);
  const setRuntimeState = useChatStore((s) => s.setRuntimeState);
  const setAppPhase = useChatStore((s) => s.setAppPhase);
  const appendUserMessage = useChatStore((s) => s.appendUserMessage);
  const setSelectedThinkingLevel = useChatStore((s) => s.setSelectedThinkingLevel);
  const setSessionControls = useChatStore((s) => s.setSessionControls);
  const enqueueMessage = useChatStore((s) => s.enqueueMessage);
  const imageGenerationEnabled = useChatStore((s) => s.imageGenerationEnabled);
  const setImageGenerationEnabled = useChatStore((s) => s.setImageGenerationEnabled);
  const imageAutoReferenceEnabled = useChatStore((s) => s.imageAutoReferenceEnabled);
  const setImageAutoReferenceEnabled = useChatStore((s) => s.setImageAutoReferenceEnabled);
  const hasSessionImage = useChatStore((s) => s.timeline.some((i) => i.kind === "image"));
  const appendImageMessage = useChatStore((s) => s.appendImageMessage);

  const composerApprovalPolicy = useUiPreferencesStore((s) => s.composerApprovalPolicy);
  const setComposerApprovalPolicy = useUiPreferencesStore(
    (s) => s.setComposerApprovalPolicy,
  );
  const sessionList = useChatStore((s) => s.sessionList);
  const startSessionInjection = useChatStore((s) => s.startSessionInjection);

  const composerCatalogError = useChatStore((s) => s.composerCatalog.error);
  const clearComposerCatalogError = useChatStore((s) => s.setComposerCatalogError);

  const {
    selectedProviderId,
    selectedModelRef,
    modelOptionsByProvider,
    providerOptions,
    setSelectedModel,
    primaryMode,
    directoryCache,
  } = useModelPickerState();
  const openSettings = useUiPreferencesStore((s) => s.openSettings);
  const [goalSheetOpen, setGoalSheetOpen] = useState(false);
  const [goalObjectiveDraft, setGoalObjectiveDraft] = useState("");
  const [goalRequestPending, setGoalRequestPending] = useState(false);

  const locale = useUiPreferencesStore((s) => s.locale);
  const [projectFiles, setProjectFiles] = useState<string[]>([]);
  const thinkingLevelOptions = useMemo(
    () =>
      THINKING_LEVELS.map((value) => ({
        value,
        label: lookup(locale, `providers.thinkingLevels.${value}`),
      })),
    [locale],
  );

  const isCompressing = useChatStore((s) => s.isCompressing);

  // Load project files when projectPath changes
  useEffect(() => {
    if (!projectPath) {
      setProjectFiles([]);
      return;
    }
    let cancelled = false;
    if (typeof window.codeWave.listProjectFiles === "function") {
      window.codeWave
        .listProjectFiles({ projectPath })
        .then((result) => {
          if (!cancelled && result.ok) {
            setProjectFiles(result.files);
          }
        })
        .catch(() => {
          // Silently ignore — files section will be empty
        });
    }
    return () => {
      cancelled = true;
    };
  }, [projectPath]);
  const canSend = canSendRuntimeMessage({ projectPath, modelDirectoryConfigured, appPhase }) && !isCompressing;
  const canAbort = canAbortRuntimeTurn(appPhase);
  const isStreaming = appPhase === "streaming";

  async function handlePickFiles() {
    const result = await window.codeWave.pickAttachments({
      multiple: true,
      includeDirs: true,
    });
    if (!result.ok) {
      useChatStore.getState().setComposerCatalogError(result.reason);
      return;
    }
    if (result.paths.length) await attachToComposer({ paths: result.paths, files: [] }, t);
  }

  function handleSelectMentionFile(relativePath: string) {
    if (!projectPath) return;
    const fullPath = projectPath + "/" + relativePath;
    void attachToComposer({ paths: [fullPath], files: [] }, t);
  }

  function handleSelectMentionSession(session: SessionListItem) {
    void startSessionInjection({
      sessionFile: session.sessionFile,
      sessionTitle: session.title,
      focus: null,
    });
  }

  async function handleSend() {
    if (useChatStore.getState().composerDraft.pendingAttachmentReads?.length) return;
    const validationError = validateDraftAgainstSessionControls(composerDraft, sessionControls);
    if (validationError) {
      useChatStore.getState().setComposerCatalogError(validationError);
      return;
    }

    const serialized = serializeComposerForSend(composerDraft);
    if (!serialized) return;
    const imageEnabled = imageGenerationEnabled && primaryMode === "build";
    if (imageEnabled) {
      const [providerId, ...modelParts] = (selectedModelRef ?? "").split(":");
      const modelId = modelParts.length > 0 ? modelParts.join(":") : undefined;
      // selectedModelRef 携带的是目录内部 modelId（UUID），上游 API 需要 modelName
      const model = directoryCache?.providers
        .find((p) => p.id === providerId)
        ?.models.find((m) => m.id === modelId)?.modelName;
      if (!providerId) {
        useChatStore.getState().setComposerCatalogError(
          t("chat.composer.imageToggle.noProvider"),
        );
        return;
      }
      appendUserMessage(serialized.text);
      setRuntimeState("streaming");
      setAppPhase("streaming");
      setComposerDraft(createInitialComposerDraft());
      let referenceImages =
        serialized.images.length > 0 ? serialized.images : undefined;
      if (!referenceImages && imageAutoReferenceEnabled) {
        const timeline = useChatStore.getState().timeline;
        for (let i = timeline.length - 1; i >= 0; i--) {
          const item = timeline[i];
          if (item.kind === "image") {
            referenceImages = [
              { type: "image", data: item.b64, mimeType: item.mimeType },
            ];
            break;
          }
        }
      }
      const result = await window.codeWave.generateImage({
        prompt: serialized.text,
        providerId,
        model,
        referenceImages,
      });
      if (result.ok) {
        appendImageMessage(result.images);
      } else {
        useChatStore.getState().applyRuntimeEvent({
          type: "text-delta",
          delta: result.reason,
        });
      }
      useChatStore.getState().setRuntimeState("ready");
      useChatStore.getState().setAppPhase("ready");
      return;
    }

    if (isCompressing || appPhase === "streaming") {
      enqueueMessage(serialized.text, serialized.images);
      setComposerDraft(createInitialComposerDraft());
      return;
    }

    const sendInput = createSendMessageInput({
      text: serialized.text,
      images: serialized.images,
      appPhase,
      thinkingLevel: selectedThinkingLevel,
    });
    if (!sendInput) {
      return;
    }

    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) {
      return;
    }
    appendUserMessage(serialized.text);
    setRuntimeState("streaming");
    setAppPhase("streaming");
    setComposerDraft(createInitialComposerDraft());
    const result = await window.codeWave.sendMessage(handle, sendInput);
    if (!result.ok) {
      useChatStore.getState().applyRuntimeEvent({
        type: "text-delta",
        delta: result.reason,
      });
      useChatStore.getState().applyRuntimeEvent({ type: "status", runtimeState: "error" });
      useChatStore.getState().setRuntimeState("error");
      useChatStore.getState().setLastError(result.reason);
      useChatStore.getState().setAppPhase("runtime-error");
    }
  }

  async function handleAbort() {
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) {
      return;
    }
    const result = await window.codeWave.abortCurrentTurn(handle);
    if (!result.ok) {
      useChatStore.getState().setComposerCatalogError(result.reason);
    }
  }

  function closeGoalSheet() {
    if (goalRequestPending) {
      return;
    }
    setGoalSheetOpen(false);
    setGoalObjectiveDraft("");
  }

  async function handleGoalEnable() {
    const objective = goalObjectiveDraft.trim();
    if (!objective) {
      return;
    }

    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) {
      return;
    }
    setGoalRequestPending(true);
    const result = await window.codeWave.setSessionGoal(handle, {
      enabled: true,
      objective,
    });
    setGoalRequestPending(false);

    if (result.ok) {
      setSessionControls(result.sessionControls);
      setGoalSheetOpen(false);
      setGoalObjectiveDraft("");
      return;
    }

    useChatStore.getState().setComposerCatalogError(result.reason);
  }

  async function clearGoal() {
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) {
      return;
    }
    const result = await window.codeWave.setSessionGoal(handle, { enabled: false });
    if (result.ok) {
      setSessionControls(result.sessionControls);
    } else {
      useChatStore.getState().setComposerCatalogError(result.reason);
    }
  }

  return (
    <form className="composer" onSubmit={(event) => event.preventDefault()}>
      <div className="composer-inner" data-streaming={isStreaming ? "true" : undefined}>
        {composerCatalogError ? (
          <div className="composer-error-banner" role="alert">
            <span className="composer-error-banner-text">{composerCatalogError}</span>
            <button
              type="button"
              className="composer-error-banner-dismiss"
              onClick={() => clearComposerCatalogError(null)}
              aria-label={t("chat.composer.controls.errorDismiss")}
            >
              ×
            </button>
          </div>
        ) : null}
        <SessionControlsBar
          sessionControls={sessionControls}
          composerApprovalPolicy={composerApprovalPolicy}
          disabled={isStreaming || isCompressing}
          onPrimaryModeChange={async (mode) => {
            const handle = useChatStore.getState().activeSessionHandle;
            if (!handle) {
              return;
            }
            const result = await window.codeWave.setSessionMode(handle, { primaryMode: mode });
            if (result.ok) setSessionControls(result.sessionControls);
          }}
          onGoalToggle={async () => {
            if (sessionControls.goal.enabled) {
              await clearGoal();
              return;
            }
            setGoalObjectiveDraft(sessionControls.goal.objective ?? "");
            setGoalSheetOpen(true);
          }}
          onApprovalPolicyChange={async (policy) => {
            const handle = useChatStore.getState().activeSessionHandle;
            if (!handle) {
              return;
            }
            const prev = useUiPreferencesStore.getState().composerApprovalPolicy;
            setComposerApprovalPolicy(policy);
            const result = await window.codeWave.setApprovalPolicy(handle, { policy });
            if (result.ok) {
              setSessionControls(result.sessionControls);
            } else {
              setComposerApprovalPolicy(prev);
              useChatStore.getState().setComposerCatalogError(result.reason);
            }
          }}
        />
        {sessionControls.goal.enabled && sessionControls.goal.objective ? (
          <div className="composer-context-strip">
            <span className="goal-pill" role="status">
              <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
              <span className="label">{t("chat.composer.controls.goalActiveLabel")}</span>
              <span className="text">{sessionControls.goal.objective}</span>
              <button
                type="button"
                className="x"
                aria-label={t("chat.composer.clearGoal")}
                onClick={() => void clearGoal()}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </span>
          </div>
        ) : null}
        <ComposerAttachmentsBar
          attachments={composerDraft.attachments}
          onRemove={(id) => setComposerDraft(removeAttachment(composerDraft, id))}
        />
        <div className="input-wrap">
          <ComposerInput
            draft={composerDraft}
            slashCommands={composerCatalog.slashCommands}
            roleAgents={composerCatalog.roleAgents}
            onDraftChange={setComposerDraft}
            onInsertSlash={(command, triggerPos) => {
              setComposerDraft(
                insertSlashToken(composerDraft, {
                  kind: "slash-command",
                  id: `slash-${command.name}`,
                  commandName: command.name,
                  displayLabel: command.name,
                  source: command.source,
                }, triggerPos),
              );
            }}
            onInsertRole={(item, triggerPos) => {
              setComposerDraft(
                insertRoleToken(composerDraft, {
                  kind: "agent-role",
                  id: `role-${item.name}`,
                  name: item.name,
                  tokenType: item.kind === "role" ? "role" : "agent",
                  source: item.source,
                }, triggerPos),
              );
            }}
            onSubmit={handleSend}
            onAddAttachments={(source) => attachToComposer(source, t)}
            projectFiles={projectFiles}
            sessions={sessionList}
            onSelectMentionFile={handleSelectMentionFile}
            onSelectMentionSession={handleSelectMentionSession}
          />
        </div>
        <div className="composer-actions">
          <div className="composer-selectors">
            <ComposerAttachButton
              disabled={isStreaming || isCompressing}
              onPickFiles={handlePickFiles}
            />
            <CascadingModelPicker
              providerOptions={providerOptions}
              modelOptionsByProvider={modelOptionsByProvider}
              selectedProviderId={selectedProviderId}
              selectedModelRef={selectedModelRef}
              onModelSelect={(nextValue) => void setSelectedModel(nextValue)}
              onAddProvider={() =>
                openSettings({ section: "models", action: "add-provider" })
              }
              disabled={isStreaming || isCompressing}
              noModelsLabel={t("chat.composer.modelPicker.noModels")}
            />
            <ComposerSelect
              value={selectedThinkingLevel}
              options={thinkingLevelOptions.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              ariaLabel={t("chat.composer.aria.thinking")}
              disabled={isStreaming || isCompressing}
              onChange={(nextValue) =>
                setSelectedThinkingLevel(nextValue as ThinkingLevel)
              }
            />
          </div>
          <div className="composer-meta">
            {!projectPath
              ? t("chat.composer.hint.chooseProject")
              : !modelDirectoryConfigured
                ? t("chat.composer.hint.configureProvider")
                : appPhase === "runtime-initializing" || appPhase === "session-restoring"
                  ? t("chat.composer.hint.starting")
                  : isCompressing
                    ? t("chat.composer.hint.compressing")
                    : isStreaming
                      ? t("chat.composer.hint.streaming")
                      : null}
          </div>
          <div className="composer-primary-actions">
            <ComposerImageToggle
              checked={imageGenerationEnabled && primaryMode === "build"}
              disabled={primaryMode === "plan" || isStreaming || isCompressing}
              onChange={() => setImageGenerationEnabled(!imageGenerationEnabled)}
              label={t("chat.composer.imageToggle.label")}
            />
            {imageGenerationEnabled && primaryMode === "build" && hasSessionImage && (
              <ComposerImageToggle
                checked={imageAutoReferenceEnabled}
                disabled={false}
                onChange={() =>
                  setImageAutoReferenceEnabled(!imageAutoReferenceEnabled)
                }
                label={t("chat.composer.imageToggle.autoReference")}
                dataControl="image-auto-reference"
              />
            )}
            <ComposerContextButton />
            <ComposerSendButton
              readingAttachments={Boolean(composerDraft.pendingAttachmentReads?.length)}
              canSend={canSend}
              canAbort={canAbort}
              onSend={handleSend}
              onAbort={handleAbort}
              isStreaming={isStreaming}
              sendLabel={t("chat.composer.send")}
              stopLabel={t("chat.composer.stop")}
            />
          </div>
        </div>
      </div>
      {goalSheetOpen ? (
        <GoalSetterModal
          objective={goalObjectiveDraft}
          onObjectiveChange={setGoalObjectiveDraft}
          onConfirm={() => void handleGoalEnable()}
          onCancel={closeGoalSheet}
          pending={goalRequestPending}
        />
      ) : null}
    </form>
  );
}
