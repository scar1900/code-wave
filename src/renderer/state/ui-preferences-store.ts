import { create } from "zustand";
import { DEFAULT_LOCALE, type Locale } from "@shared/types/locale";
import type { ApprovalPolicyUi } from "@shared/contracts/ipc";
import type { SettingsIntent } from "./settings-navigation";

export type AppView = "chat" | "settings" | "marketplace";

type UiPreferencesState = {
  locale: Locale;
  view: AppView;
  lastProjectId?: string;
  composerApprovalPolicy: ApprovalPolicyUi;
  settingsIntent: SettingsIntent | null;
  setLocale: (locale: Locale) => void;
  setView: (view: AppView) => void;
  setLastProjectId: (projectId?: string) => void;
  setComposerApprovalPolicy: (policy: ApprovalPolicyUi) => void;
  openSettings: (input: Omit<SettingsIntent, "id">) => void;
  consumeSettingsIntent: (id: string) => void;
  hydrate: (input: {
    locale: Locale;
    lastView: AppView;
    lastProjectId?: string;
    composerApprovalPolicy?: ApprovalPolicyUi;
  }) => void;
};

export const useUiPreferencesStore = create<UiPreferencesState>((set) => ({
  locale: DEFAULT_LOCALE,
  view: "chat",
  lastProjectId: undefined,
  composerApprovalPolicy: "approval",
  settingsIntent: null,
  setLocale: (locale) => set({ locale }),
  setView: (view) => set({ view }),
  setLastProjectId: (lastProjectId) => set({ lastProjectId }),
  setComposerApprovalPolicy: (composerApprovalPolicy) => set({ composerApprovalPolicy }),
  openSettings: (input) => {
    const id = crypto.randomUUID();
    set({ view: "settings", settingsIntent: { id, ...input } });
  },
  consumeSettingsIntent: (id) => {
    set((state) => state.settingsIntent?.id === id ? { settingsIntent: null } : {});
  },
  hydrate: ({ locale, lastView, lastProjectId, composerApprovalPolicy }) =>
    set((state) => ({
      locale,
      view: state.view === "chat" ? lastView : state.view,
      lastProjectId,
      composerApprovalPolicy: composerApprovalPolicy ?? "approval",
      settingsIntent: null,
    })),
}));
