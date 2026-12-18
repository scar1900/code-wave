import { beforeEach, describe, expect, it } from "vitest";
import { useUiPreferencesStore } from "./ui-preferences-store";

describe("useUiPreferencesStore", () => {
  beforeEach(() => {
    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
      composerApprovalPolicy: "approval",
    });
  });

  it("defaults to zh-CN locale and chat view", () => {
    const state = useUiPreferencesStore.getState();
    expect(state.locale).toBe("zh-CN");
    expect(state.view).toBe("chat");
    expect(state.lastProjectId).toBeUndefined();
  });

  it("updates locale via setLocale", () => {
    useUiPreferencesStore.getState().setLocale("en-US");
    expect(useUiPreferencesStore.getState().locale).toBe("en-US");
  });

  it("switches to the settings view", () => {
    useUiPreferencesStore.getState().setView("settings");
    expect(useUiPreferencesStore.getState().view).toBe("settings");
  });

  it("switches back to the chat view", () => {
    useUiPreferencesStore.getState().setView("settings");
    useUiPreferencesStore.getState().setView("chat");
    expect(useUiPreferencesStore.getState().view).toBe("chat");
  });

  it("hydrates from persisted input", () => {
    useUiPreferencesStore.getState().hydrate({
      locale: "en-US",
      lastView: "settings",
      lastProjectId: "proj-123",
    });
    const state = useUiPreferencesStore.getState();
    expect(state.locale).toBe("en-US");
    expect(state.view).toBe("settings");
    expect(state.lastProjectId).toBe("proj-123");
  });

  it("hydrates without lastProjectId", () => {
    useUiPreferencesStore.getState().hydrate({
      locale: "en-US",
      lastView: "chat",
    });
    expect(useUiPreferencesStore.getState().lastProjectId).toBeUndefined();
  });

  it("sets lastProjectId", () => {
    useUiPreferencesStore.getState().setLastProjectId("proj-456");
    expect(useUiPreferencesStore.getState().lastProjectId).toBe("proj-456");
  });

  it("hydrates the composer approval policy when present", () => {
    useUiPreferencesStore.getState().hydrate({
      locale: "en-US",
      lastView: "chat",
      lastProjectId: "proj-123",
      composerApprovalPolicy: "yolo",
    });

    expect(useUiPreferencesStore.getState().composerApprovalPolicy).toBe("yolo");
  });

  it("does not overwrite an early navigation choice during hydrate", () => {
    useUiPreferencesStore.getState().setView("marketplace");
    useUiPreferencesStore.getState().hydrate({
      locale: "en-US",
      lastView: "settings",
    });

    expect(useUiPreferencesStore.getState().view).toBe("marketplace");
  });

  it("openSettings sets view to settings and creates settingsIntent", () => {
    useUiPreferencesStore.getState().openSettings({ section: "models", action: "add-provider" });
    const state = useUiPreferencesStore.getState();
    expect(state.view).toBe("settings");
    expect(state.settingsIntent).not.toBeNull();
    expect(state.settingsIntent!.section).toBe("models");
    expect(state.settingsIntent!.action).toBe("add-provider");
    expect(state.settingsIntent!.id).toBeTruthy();
  });

  it("consumeSettingsIntent clears only the matching id", () => {
    const store = useUiPreferencesStore.getState();
    store.openSettings({ section: "models" });
    const intentId = useUiPreferencesStore.getState().settingsIntent!.id;

    store.consumeSettingsIntent("wrong-id");
    expect(useUiPreferencesStore.getState().settingsIntent).not.toBeNull();

    store.consumeSettingsIntent(intentId);
    expect(useUiPreferencesStore.getState().settingsIntent).toBeNull();
  });
});
