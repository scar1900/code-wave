// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { HarnessSettingsSection } from "./HarnessSettingsSection";

vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

const chatState = vi.hoisted(() => ({ projectPath: "/test" as string | null }));
vi.mock("@renderer/features/chat/chat-store", () => ({
  useChatStore: (selector: (state: { projectPath: string | null }) => unknown) =>
    selector(chatState),
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("HarnessSettingsSection project memory card", () => {
  let root: ReactDOM.Root;
  let setContextCompressionConfig: Mock;
  let setProjectMemoryConfig: Mock;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    chatState.projectPath = "/test";
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    setContextCompressionConfig = vi.fn(async () => ({ ok: true }));
    setProjectMemoryConfig = vi.fn(async () => ({ ok: true }));
    window.codeWave = {
      getContextCompressionConfig: vi.fn(async () => ({ autoThreshold: 0.8 })),
      getProjectMemoryConfig: vi.fn(async () => ({ enabled: true })),
      setContextCompressionConfig,
      setProjectMemoryConfig,
    } as unknown as Window["codeWave"];
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    document.body.innerHTML = "";
  });

  async function render() {
    act(() => {
      root.render(<HarnessSettingsSection />);
    });
    await act(async () => {});
  }

  it("renders compression, cache enhancement, and project memory cards", async () => {
    await render();

    expect(document.querySelectorAll(".settings-card").length).toBe(3);
    expect(document.body.textContent).toContain("settings.projectMemory.enabledLabel");
    expect(document.body.textContent).toContain("settings.projectMemory.nextSessionHint");
  });

  it("toggling the project memory switch persists only the memory config", async () => {
    await render();

    const switches = document.querySelectorAll<HTMLInputElement>(".settings-switch input");
    expect(switches.length).toBe(2);
    const memorySwitch = switches[switches.length - 1]!;
    expect(memorySwitch.checked).toBe(true);

    await act(async () => {
      memorySwitch.click();
    });

    expect(setProjectMemoryConfig).toHaveBeenCalledWith("/test", { enabled: false });
    expect(setContextCompressionConfig).not.toHaveBeenCalled();
    expect(memorySwitch.checked).toBe(false);
  });

  it("shows the open-project hint when no project is open", async () => {
    chatState.projectPath = null;
    await render();

    const empty = document.querySelector(".settings-empty-copy");
    expect(empty).not.toBeNull();
    expect(empty!.textContent).toBe("settings.contextCompression.openProjectHint");
    expect(setProjectMemoryConfig).not.toHaveBeenCalled();
  });
});
