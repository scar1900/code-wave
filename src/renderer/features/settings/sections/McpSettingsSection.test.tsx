// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { McpServerAuthState, McpServerEntry } from "@shared/contracts/ipc";
import {
  BROWSER_PRESETS,
  McpSettingsSection,
  resolveMcpAuthUi,
  resolvePresetInstallState,
} from "./McpSettingsSection";

vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string, vars?: Record<string, string | number>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function server(name: string): McpServerEntry {
  return { name, enabled: true, type: "stdio" };
}

describe("resolvePresetInstallState", () => {
  it("reports installed when a server with the preset name exists", () => {
    expect(resolvePresetInstallState([server("chrome-devtools")], "chrome-devtools")).toBe(
      "installed",
    );
    expect(resolvePresetInstallState([server("playwright")], "playwright")).toBe("installed");
  });

  it("reports not-installed when no server matches the preset name", () => {
    expect(resolvePresetInstallState([], "chrome-devtools")).toBe("not-installed");
    expect(resolvePresetInstallState([server("chrome-devtools")], "playwright")).toBe(
      "not-installed",
    );
    expect(resolvePresetInstallState([server("some-other")], "chrome-devtools")).toBe(
      "not-installed",
    );
  });

  it("covers all presets declared in BROWSER_PRESETS", () => {
    expect(BROWSER_PRESETS.map((preset) => preset.name)).toEqual([
      "chrome-devtools",
      "playwright",
    ]);
  });
});

describe("resolveMcpAuthUi", () => {
  it.each<[string, McpServerAuthState | undefined, boolean, boolean, string | null, string | null]>([
    ["undefined-state", undefined, true, false, null, null],
    ["disabled-server", "authorized", false, false, null, null],
    [
      "unauthorized",
      "unauthorized",
      true,
      false,
      "settings.mcp.auth.unauthorized",
      "settings.mcp.auth.authorize",
    ],
    [
      "authorized",
      "authorized",
      true,
      false,
      "settings.mcp.auth.authorized",
      "settings.mcp.auth.reauthorize",
    ],
    [
      "expired",
      "expired",
      true,
      false,
      "settings.mcp.auth.expired",
      "settings.mcp.auth.reauthorize",
    ],
    ["busy", "unauthorized", true, true, "settings.mcp.auth.unauthorized", "settings.mcp.auth.authorizing"],
  ])("maps %s to auth UI keys", (_name, state, enabled, busy, labelKey, buttonKey) => {
    const ui = resolveMcpAuthUi(state, enabled, busy);
    expect(ui?.labelKey ?? null).toBe(labelKey);
    expect(ui?.buttonKey ?? null).toBe(buttonKey);
  });
});

describe("McpSettingsSection browser presets", () => {
  let root: ReactDOM.Root;
  let getMcpServers: Mock;
  let getPreviewBrowserStatus: Mock;
  let installPreviewMcpPreset: Mock;
  let setMcpServerEnabled: Mock;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    getMcpServers = vi.fn(async () => ({ ok: true, servers: [] }));
    getPreviewBrowserStatus = vi.fn(async () => ({
      ok: true,
      status: { state: "not-started" },
      electronCdpUrl: null,
      uvxAvailable: true,
    }));
    installPreviewMcpPreset = vi.fn();
    setMcpServerEnabled = vi.fn(async () => ({ ok: true }));
    window.codeWave = {
      getMcpServers,
      getPreviewBrowserStatus,
      installPreviewMcpPreset,
      setMcpServerEnabled,
      getMcpAuthStates: vi.fn(async () => ({ ok: true, states: {} })),
      subscribeRuntimeEvents: vi.fn(() => () => {}),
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
      root.render(<McpSettingsSection />);
    });
    await act(async () => {});
  }

  function presetButton(name: string): HTMLButtonElement {
    const button = document.querySelector<HTMLButtonElement>(`[data-preset="${name}"]`);
    if (!button) throw new Error(`Preset install button for "${name}" is missing.`);
    return button;
  }

  function presetRow(name: string): HTMLElement {
    const row = document.querySelector<HTMLElement>(`[data-preset-row="${name}"]`);
    if (!row) throw new Error(`Preset row for "${name}" is missing.`);
    return row;
  }

  function presetsCard(): HTMLElement {
    const card = document.querySelector<HTMLElement>(".settings-card");
    if (!card) throw new Error("Browser presets card is missing.");
    return card;
  }

  it("shows each preset as installed or not-installed from getMcpServers", async () => {
    getMcpServers.mockResolvedValue({ ok: true, servers: [server("chrome-devtools")] });
    await render();

    expect(presetButton("chrome-devtools").disabled).toBe(true);
    expect(presetRow("chrome-devtools").textContent).toContain(
      "settings.mcp.browserPresets.installed",
    );
    expect(presetButton("playwright").disabled).toBe(false);
    expect(presetRow("playwright").textContent).toContain(
      "settings.mcp.browserPresets.notInstalled",
    );
  });

  it("disables the button while installing and refreshes servers on success", async () => {
    let servers: McpServerEntry[] = [];
    getMcpServers.mockImplementation(async () => ({ ok: true, servers }));
    const pending = Promise.withResolvers<{ ok: true; server: string }>();
    installPreviewMcpPreset.mockImplementation(() => pending.promise);

    await render();
    const button = presetButton("playwright");
    expect(button.disabled).toBe(false);

    act(() => {
      button.click();
    });
    await act(async () => {});

    expect(installPreviewMcpPreset).toHaveBeenCalledWith({ preset: "playwright" });
    expect(button.disabled).toBe(true);
    expect(presetRow("playwright").textContent).toContain(
      "settings.mcp.browserPresets.installing",
    );
    expect(getMcpServers).toHaveBeenCalledTimes(1);

    servers = [server("chrome-devtools"), server("playwright")];
    await act(async () => {
      pending.resolve({ ok: true, server: "playwright" });
    });

    // Install success refreshes both the server list and the browser status.
    expect(getMcpServers).toHaveBeenCalledTimes(2);
    expect(getPreviewBrowserStatus).toHaveBeenCalledTimes(2);
    expect(presetButton("playwright").disabled).toBe(true);
    expect(presetRow("playwright").textContent).toContain(
      "settings.mcp.browserPresets.installed",
    );
  });

  it("shows the failure reason when installing a preset fails", async () => {
    installPreviewMcpPreset.mockResolvedValue({
      ok: false,
      reason: "preset unavailable",
    });
    await render();

    act(() => {
      presetButton("playwright").click();
    });
    await act(async () => {});

    const alert = document.querySelector<HTMLElement>(".settings-alert-error");
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain("preset unavailable");
    expect(presetButton("playwright").disabled).toBe(false);
    expect(presetRow("playwright").textContent).toContain(
      "settings.mcp.browserPresets.notInstalled",
    );
  });

  it("hides the shared session port when no preset is installed", async () => {
    getPreviewBrowserStatus.mockResolvedValue({
      ok: true,
      status: { state: "running", port: 9222 },
    });
    await render();

    expect(presetsCard().textContent).toContain(
      "settings.mcp.browserPresets.sharedSessionRunningNoPort",
    );
    expect(presetsCard().textContent).not.toContain("9222");
  });

  it("shows the shared session port once a preset is installed", async () => {
    getMcpServers.mockResolvedValue({ ok: true, servers: [server("chrome-devtools")] });
    getPreviewBrowserStatus.mockResolvedValue({
      ok: true,
      status: { state: "running", port: 9222 },
    });
    await render();

    expect(presetsCard().textContent).toContain(
      "settings.mcp.browserPresets.sharedSessionRunning",
    );
    expect(presetsCard().textContent).toContain("9222");
  });

  it("shows the unavailable session state from getPreviewBrowserStatus", async () => {
    getPreviewBrowserStatus.mockResolvedValue({
      ok: true,
      status: { state: "unavailable", reason: "no browser" },
    });
    await render();
    expect(presetsCard().textContent).toContain(
      "settings.mcp.browserPresets.sharedSessionUnavailable",
    );
  });

  it("shows the not-started session state from getPreviewBrowserStatus", async () => {
    getPreviewBrowserStatus.mockResolvedValue({ ok: true, status: { state: "not-started" } });
    await render();
    expect(presetsCard().textContent).toContain(
      "settings.mcp.browserPresets.sharedSessionNotStarted",
    );
  });

  it("shows the built-in browser agent ready state with the CDP port", async () => {
    getPreviewBrowserStatus.mockResolvedValue({
      ok: true,
      status: { state: "not-started" },
      electronCdpUrl: "http://127.0.0.1:9333",
      uvxAvailable: true,
    });
    await render();

    expect(presetsCard().textContent).toContain(
      "settings.mcp.browserPresets.browserUseBuiltinReady",
    );
    expect(presetsCard().textContent).toContain('"port":"9333"');
    expect(presetsCard().textContent).not.toContain("browserUseBuiltinNoUvx");
    expect(presetsCard().textContent).not.toContain("browserUseBuiltinCdpUnavailable");
  });

  it("shows the no-uv state when uvx is unavailable", async () => {
    getPreviewBrowserStatus.mockResolvedValue({
      ok: true,
      status: { state: "not-started" },
      electronCdpUrl: "http://127.0.0.1:9333",
      uvxAvailable: false,
    });
    await render();

    expect(presetsCard().textContent).toContain(
      "settings.mcp.browserPresets.browserUseBuiltinNoUvx",
    );
    expect(presetsCard().textContent).not.toContain("browserUseBuiltinReady");
    expect(presetsCard().textContent).not.toContain("browserUseBuiltinCdpUnavailable");
  });

  it("shows the CDP-unavailable state when electronCdpUrl is null", async () => {
    getPreviewBrowserStatus.mockResolvedValue({
      ok: true,
      status: { state: "not-started" },
      electronCdpUrl: null,
      uvxAvailable: true,
    });
    await render();

    expect(presetsCard().textContent).toContain(
      "settings.mcp.browserPresets.browserUseBuiltinCdpUnavailable",
    );
    expect(presetsCard().textContent).not.toContain("browserUseBuiltinReady");
    expect(presetsCard().textContent).not.toContain("browserUseBuiltinNoUvx");
  });
});
