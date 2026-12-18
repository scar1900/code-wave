import { resolveSessionModelRef } from "@shared/types/provider";
import { useChatStore } from "./chat-store";

export async function refreshComposerCatalog(): Promise<void> {
  useChatStore.getState().setComposerCatalogLoading(true);
  const result = await window.codeWave.getComposerCatalog();
  if (!result.ok) {
    useChatStore.getState().setComposerCatalogError(result.reason);
    return;
  }
  useChatStore.getState().setComposerCatalog({
    slashCommands: result.slashCommands,
    roleAgents: result.roleAgents,
  });
  useChatStore.getState().setSessionControls(result.sessionControls);
}

export async function applyActiveModelThinkingLevel(): Promise<void> {
  const directory = await window.codeWave.getModelDirectory();
  const state = useChatStore.getState();
  const handle = state.activeSessionHandle;
  if (!handle) return;
  const session = state.sessionsById[handle];
  if (!session) return;
  const effectiveRef = resolveSessionModelRef(
    directory,
    session.modelOverrides,
    session.sessionControls.primaryMode,
  );
  if (!effectiveRef) return;
  const provider = directory.providers.find(
    (p) => p.id === effectiveRef.providerId,
  );
  const model = provider?.models.find((m) => m.id === effectiveRef.modelId);
  if (model) {
    useChatStore.getState().setSelectedThinkingLevel(model.defaultThinkingLevel);
  }
}
