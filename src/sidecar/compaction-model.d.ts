export function applyCompactionModel(
  model: { provider: string; id: string } | null | undefined,
  settings: { getModelRole(role: string): string | undefined } | null | undefined,
): { provider: string; id: string; compactionModel?: string } | null | undefined;
