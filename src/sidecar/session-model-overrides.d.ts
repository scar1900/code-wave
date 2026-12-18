import type { ConfiguredModelRef, SessionModelOverrides } from "@shared/types/provider";

export declare const SESSION_MODEL_OVERRIDES_CUSTOM_TYPE = "codewave-model-overrides";
export declare function createEmptySessionModelOverrides(): SessionModelOverrides;
export declare function isConfiguredModelRef(value: unknown): value is ConfiguredModelRef;
export declare function normalizeSessionModelOverrides(value: unknown): SessionModelOverrides;
export declare function readSessionModelOverrides(sessionManager: {
  getBranch(): unknown[];
}): SessionModelOverrides;
export declare function writeSessionModelOverrides(
  sessionManager: { appendCustomEntry(customType: string, data: unknown): void },
  overrides: unknown,
): SessionModelOverrides;
