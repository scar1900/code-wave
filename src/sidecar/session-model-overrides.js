// src/sidecar/session-model-overrides.js

export const SESSION_MODEL_OVERRIDES_CUSTOM_TYPE = "codewave-model-overrides";

export function createEmptySessionModelOverrides() {
  return { build: null, plan: null };
}

export function isConfiguredModelRef(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.providerId === "string" &&
    value.providerId.length > 0 &&
    typeof value.modelId === "string" &&
    value.modelId.length > 0
  );
}

export function normalizeSessionModelOverrides(value) {
  // Accept null/undefined/non-object → empty overrides
  if (value === null || value === undefined || typeof value !== "object") {
    return createEmptySessionModelOverrides();
  }
  const build = isConfiguredModelRef(value.build)
    ? { providerId: value.build.providerId, modelId: value.build.modelId }
    : null;
  const plan = isConfiguredModelRef(value.plan)
    ? { providerId: value.plan.providerId, modelId: value.plan.modelId }
    : null;
  return { build, plan };
}

export function readSessionModelOverrides(sessionManager) {
  const branch = sessionManager.getBranch();
  let result = createEmptySessionModelOverrides();
  for (const entry of branch) {
    if (
      entry &&
      entry.type === "custom" &&
      entry.customType === SESSION_MODEL_OVERRIDES_CUSTOM_TYPE
    ) {
      result = normalizeSessionModelOverrides(entry.data);
    }
  }
  return result;
}

export function writeSessionModelOverrides(sessionManager, overrides) {
  const normalized = normalizeSessionModelOverrides(overrides);
  sessionManager.appendCustomEntry(
    SESSION_MODEL_OVERRIDES_CUSTOM_TYPE,
    normalized,
  );
  return normalized;
}
