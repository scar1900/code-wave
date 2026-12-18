// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";

vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

let mockSettingsIntent: { id: string; section: string; action?: string } | null = null;
const mockConsumeSettingsIntent = vi.fn();
const mockSetView = vi.fn();
vi.mock("@renderer/state/ui-preferences-store", () => ({
  useUiPreferencesStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      setView: mockSetView,
      settingsIntent: mockSettingsIntent,
      consumeSettingsIntent: mockConsumeSettingsIntent,
    }),
}));


vi.mock("./SettingsSidebar", () => ({
  SettingsSidebar: () => null,
}));

vi.mock("./sections/GeneralSettingsSection", () => ({
  GeneralSettingsSection: () => null,
}));

vi.mock("./sections/SkillProvidersSettingsSection", () => ({
  SkillProvidersSettingsSection: () => null,
}));

vi.mock("./sections/McpSettingsSection", () => ({
  McpSettingsSection: () => null,
}));

vi.mock("./sections/HarnessSettingsSection", () => ({
  HarnessSettingsSection: () => null,
}));

const modelsSectionSpy = vi.fn();
vi.mock("./sections/ModelsSettingsSection", () => ({
  ModelsSettingsSection: (props: Record<string, unknown>) => {
    modelsSectionSpy(props);
    return null;
  },
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("SettingsPage settings intent", () => {
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    mockSettingsIntent = null;
    modelsSectionSpy.mockClear();
    mockConsumeSettingsIntent.mockClear();
    mockSetView.mockClear();

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    document.body.innerHTML = "";
  });

  async function render() {
    await act(async () => {
      root.render(<SettingsPage />);
    });
  }

  it("renders without crashing when no intent is present", async () => {
    await render();
    expect(modelsSectionSpy).not.toHaveBeenCalled();
  });

  it("switches to the models section and passes addProviderRequestId when the intent targets models", async () => {
    mockSettingsIntent = { id: "intent-123", section: "models", action: "add-provider" };
    await render();

    expect(modelsSectionSpy).toHaveBeenCalled();
    const lastProps = modelsSectionSpy.mock.calls.at(-1)![0];
    expect(lastProps.addProviderRequestId).toBe("intent-123");
    expect(lastProps.onAddProviderRequestHandled).toBe(mockConsumeSettingsIntent);
  });

  it("passes a null addProviderRequestId for a models intent without add-provider action", async () => {
    mockSettingsIntent = { id: "intent-456", section: "models" };
    await render();

    expect(modelsSectionSpy).toHaveBeenCalled();
    const lastProps = modelsSectionSpy.mock.calls.at(-1)![0];
    expect(lastProps.addProviderRequestId).toBeNull();
    expect(lastProps.onAddProviderRequestHandled).toBe(mockConsumeSettingsIntent);
  });
});
