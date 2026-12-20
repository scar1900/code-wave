// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ModelsSettingsSection } from "./ModelsSettingsSection";

vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

vi.mock("@renderer/features/chat/chat-store", () => ({
  useChatStore: Object.assign(
    (selector?: (state: unknown) => unknown) => (selector ? selector({}) : {}),
    { getState: () => ({ incrementModelDirectoryVersion: () => {} }) },
  ),
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const fetchedModels = [
  { id: "new-model-a", label: "new-model-a", contextSize: 64_000, supportsImage: true },
  { id: "old-model", label: "old-model", contextSize: 128_000 },
];

function createDirectory() {
  return {
    ok: true as const,
    providers: [
      {
        id: "prov-1",
        type: "openai-compatible",
        label: "Test Prov",
        baseUrl: "http://127.0.0.1:9/v1",
        hasStoredApiKey: false,
        hasOAuth: false,
        models: [
          {
            id: "row-1",
            modelName: "first-model",
            modelLabel: "First",
            contextSize: 8192,
            defaultThinkingLevel: "medium",
          },
          {
            id: "row-2",
            modelName: "old-model",
            modelLabel: "Old",
            contextSize: 8192,
            defaultThinkingLevel: "medium",
          },
        ],
      },
    ],
    activeModelRef: null,
    routing: { assignments: {} },
    mainAgentOrchestrator: true,
    maxParallelSubagents: 3,
    isConfigured: true,
  };
}

function createOAuthDirectory(hasOAuth = false) {
  return {
    ok: true as const,
    providers: [
      {
        id: "oauth-1",
        type: "openai-codex" as const,
        label: "Codex",
        baseUrl: "",
        hasStoredApiKey: false,
        hasOAuth,
        models: [],
      },
    ],
    activeModelRef: null,
    routing: { assignments: {} },
    mainAgentOrchestrator: true,
    maxParallelSubagents: 3,
    isConfigured: true,
  };
}

describe("ModelsSettingsSection model discovery", () => {
  let root: ReactDOM.Root;
  let listProviderModels: Mock;
  let subscribeRuntimeEvents: Mock;
  let authorizeProviderOAuth: Mock;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    listProviderModels = vi.fn();
    subscribeRuntimeEvents = vi.fn(() => () => {});
    authorizeProviderOAuth = vi.fn(async () => ({ ok: true }));
    const directory = createDirectory();
    window.codeWave = {
      getModelDirectory: vi.fn(async () => directory),
      listProviderModels,
      saveModelDirectory: vi.fn(async () => ({ ok: true })),
      getAppStatus: vi.fn(async () => ({})),
      initializeRuntime: vi.fn(async () => ({})),
      subscribeRuntimeEvents,
      authorizeProviderOAuth,
    } as unknown as Window["codeWave"];
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  async function render() {
    act(() => {
      root.render(<ModelsSettingsSection />);
    });
    await act(async () => {});
  }

  function providerFetchButton(): HTMLButtonElement {
    const button = document.querySelector<HTMLButtonElement>(".settings-provider-fetch");
    if (!button) throw new Error("Provider fetch button is missing.");
    return button;
  }

  function modelFetchButton(index = 0): HTMLButtonElement {
    const button = document.querySelectorAll<HTMLButtonElement>(
      '.settings-model-fetch[aria-haspopup="dialog"]',
    )[index];
    if (!button) throw new Error("Model fetch button is missing.");
    return button;
  }

  async function click(button: Element) {
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  async function changeInput(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    if (!setter) throw new Error("Input value setter is missing.");

    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows a disabled loading state and passes normalized discovery input", async () => {
    const pending = Promise.withResolvers<typeof fetchedModels>();
    listProviderModels.mockReturnValue(pending.promise);
    await render();

    const button = providerFetchButton();
    await click(button);

    expect(button.textContent).toContain("settings.models.fetching");
    expect(button.classList).toContain("is-loading");
    expect(button.disabled).toBe(true);
    expect(listProviderModels).toHaveBeenCalledWith({
      providerId: "prov-1",
      provider: "openai-compatible",
      apiKey: undefined,
      baseUrl: "http://127.0.0.1:9/v1",
    });
  });

  it("shows fetched models in a popover and applies a chosen model", async () => {
    listProviderModels.mockResolvedValue(fetchedModels);
    await render();

    const providerButton = providerFetchButton();
    await click(providerButton);

    const card = document.querySelector(".settings-provider-card");
    expect(providerButton.textContent).toContain("settings.models.autoFetch");
    expect(providerButton.classList).toContain("has-data");
    expect(card?.classList).toContain("has-fetched-models");
    expect(card?.querySelector(".settings-model-fetch")).not.toBeNull();

    const anchor = modelFetchButton();
    await click(anchor);

    const popover = document.querySelector<HTMLElement>(".settings-model-fetch-popover");
    if (!popover) throw new Error("Fetched model popover is missing.");
    expect(popover.getAttribute("role")).toBe("dialog");
    expect(popover.id).toBe(anchor.getAttribute("aria-controls"));
    expect(popover.querySelector(".settings-model-fetch-popover-header")?.textContent).toContain(
      "Test Prov",
    );
    expect(popover.querySelector(".settings-model-fetch-popover-count")?.textContent).toBe(
      "settings.models.availableModelCount",
    );

    const options = popover.querySelectorAll<HTMLButtonElement>(
      ".settings-model-fetch-popover-item",
    );
    expect(options).toHaveLength(2);
    const newModelOption = Array.from(options).find(
      (option) => option.querySelector(".settings-model-fetch-popover-id")?.textContent === "new-model-a",
    );
    const oldModelOption = Array.from(options).find(
      (option) => option.querySelector(".settings-model-fetch-popover-id")?.textContent === "old-model",
    );
    if (!newModelOption || !oldModelOption) throw new Error("Fetched model option is missing.");
    expect(newModelOption.getAttribute("tabindex")).toBeNull();
    expect(oldModelOption.getAttribute("tabindex")).toBeNull();
    // new-model-a has supportsImage: true so it should have a vision badge
    expect(newModelOption.querySelector(".settings-model-fetch-popover-badge")).not.toBeNull();
    // old-model is already in the directory so it has the "already added" badge
    expect(oldModelOption.querySelector(".settings-model-fetch-popover-badge")).not.toBeNull();
    expect(document.activeElement).toBe(newModelOption);

    await click(newModelOption);

    const row = document.querySelector<HTMLElement>(".settings-model-row");
    if (!row) throw new Error("First model row is missing.");
    const inputs = row.querySelectorAll<HTMLInputElement>(".settings-model-input");
    expect(Array.from(inputs, (input) => input.value)).toEqual([
      "new-model-a",
      "new-model-a",
      "64000",
    ]);
    expect(
      row.querySelector<HTMLElement>(".settings-model-select-trigger .settings-select-trigger-label")
        ?.textContent,
    ).toBe("settings.models.thinkingLevels.medium");
    // supportsImage was set to true from the fetched option
    const visionCheckbox = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(visionCheckbox).not.toBeNull();
    expect(visionCheckbox?.checked).toBe(true);
    expect(document.querySelector(".settings-model-fetch-popover")).toBeNull();
  });

  it("keeps an empty successful discovery ready and shows its empty popover", async () => {
    listProviderModels.mockResolvedValue([]);
    await render();

    await click(providerFetchButton());

    expect(document.querySelector(".settings-provider-card")?.classList).toContain(
      "has-fetched-models",
    );
    await click(modelFetchButton());

    expect(document.querySelector(".settings-model-fetch-popover-empty")?.textContent).toBe(
      "settings.models.noFetchedModels",
    );
  });

  it("shows a fetch error for two seconds before returning to idle", async () => {
    vi.useFakeTimers();
    listProviderModels.mockRejectedValue(new Error("boom"));
    await render();

    const button = providerFetchButton();
    await click(button);
    await act(async () => {});

    expect(button.textContent).toContain("settings.models.fetchFailed");
    expect(button.classList).toContain("is-error");
    expect(button.getAttribute("title")).toBe("boom");

    await act(async () => {
      vi.advanceTimersByTime(1999);
    });
    expect(button.textContent).toContain("settings.models.fetchFailed");

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(button.textContent).toContain("settings.models.autoFetch");
    expect(button.classList).not.toContain("is-error");
    vi.useRealTimers();
  });

  it("invalidates a pending discovery when the base URL changes", async () => {
    const pending = Promise.withResolvers<typeof fetchedModels>();
    listProviderModels.mockReturnValue(pending.promise);
    await render();

    const button = providerFetchButton();
    await click(button);
    expect(button.classList).toContain("is-loading");

    const baseUrl = document.querySelector<HTMLInputElement>(".settings-provider-fields input");
    if (!baseUrl) throw new Error("Base URL input is missing.");
    await changeInput(baseUrl, "http://changed/v1");

    expect(button.textContent).toContain("settings.models.autoFetch");
    expect(button.classList).not.toContain("is-loading");
    await act(async () => {
      pending.resolve(fetchedModels);
    });

    expect(button.classList).not.toContain("has-data");
    expect(document.querySelector(".settings-provider-card")?.classList).not.toContain(
      "has-fetched-models",
    );
  });

  it("exposes dialog attributes and restores focus after Escape or outside pointerdown", async () => {
    listProviderModels.mockResolvedValue(fetchedModels);
    await render();
    await click(providerFetchButton());

    const anchor = modelFetchButton();
    expect(anchor.getAttribute("aria-haspopup")).toBe("dialog");
    expect(anchor.getAttribute("aria-expanded")).not.toBe("true");

    await click(anchor);
    const popover = document.querySelector<HTMLElement>(".settings-model-fetch-popover");
    if (!popover) throw new Error("Fetched model popover is missing.");
    expect(anchor.getAttribute("aria-expanded")).toBe("true");
    expect(anchor.getAttribute("aria-controls")).toBe(popover.id);
    expect(anchor.getAttribute("aria-controls")).toBe("settings-model-picker-prov-1-row-1");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector(".settings-model-fetch-popover")).toBeNull();
    expect(document.activeElement).toBe(anchor);

    await click(anchor);
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(document.querySelector(".settings-model-fetch-popover")).toBeNull();
    expect(document.activeElement).toBe(anchor);
  });

  it("invalidates a pending discovery when its provider is removed", async () => {
    const pending = Promise.withResolvers<typeof fetchedModels>();
    listProviderModels.mockReturnValue(pending.promise);
    await render();

    await click(providerFetchButton());
    const deleteButton = document.querySelector<HTMLButtonElement>(".settings-provider-card-delete");
    if (!deleteButton) throw new Error("Provider delete button is missing.");
    await click(deleteButton);

    await act(async () => {
      pending.resolve(fetchedModels);
    });

    expect(document.querySelector(".settings-provider-card")).toBeNull();
    expect(document.querySelector(".settings-provider-fetch.has-data")).toBeNull();
  });

  it("adds a provider when addProviderRequestId is provided", async () => {
    const onHandled = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();

    await act(async () => {
      root.render(
        <ModelsSettingsSection
          addProviderRequestId="test-123"
          onAddProviderRequestHandled={onHandled}
        />,
      );
    });

    expect(document.querySelectorAll(".settings-provider-card")).toHaveLength(2);

    const raf = Promise.withResolvers<void>();
    requestAnimationFrame(() => raf.resolve());
    await act(async () => {
      await raf.promise;
    });

    expect(onHandled).toHaveBeenCalledWith("test-123");
  });

  it("hides Base URL/API key fields and shows the authorize button between alias and type for openai-codex", async () => {
    window.codeWave.getModelDirectory = vi.fn(async () => createOAuthDirectory());
    await render();

    const card = document.querySelector(".settings-provider-card");
    if (!card) throw new Error("Provider card is missing.");
    // OAuth 供应商没有 Base URL / API key 输入。
    expect(card.querySelector(".settings-provider-fields")).toBeNull();

    const head = card.querySelector(".settings-provider-head");
    if (!head) throw new Error("Provider head is missing.");

    const alias = head.querySelector(".settings-provider-alias");
    const oauthButton = head.querySelector(".settings-provider-oauth");
    const typeShell = head.querySelector(".settings-provider-type-shell");
    const fetchButton = head.querySelector(
      ".settings-provider-fetch:not(.settings-provider-oauth)",
    );
    const deleteButton = head.querySelector(".settings-provider-card-delete");
    if (!alias || !oauthButton || !typeShell || !fetchButton || !deleteButton) {
      throw new Error("Provider header controls are missing.");
    }

    // 控制按钮统一收进头部右侧组：alias → head-actions(oauth → type → fetch → delete)。
    const actions = head.querySelector(".settings-provider-head-actions");
    if (!actions) throw new Error("Provider head actions group is missing.");

    const headOrder = [alias, actions].map((node) =>
      Array.prototype.indexOf.call(head.children, node),
    );
    expect(headOrder).toEqual([...headOrder].sort((a, b) => a - b));

    const actionOrder = [oauthButton, typeShell, fetchButton, deleteButton].map((node) =>
      Array.prototype.indexOf.call(actions.children, node),
    );
    expect(actionOrder).toEqual([...actionOrder].sort((a, b) => a - b));

    expect(oauthButton.classList).toContain("settings-provider-fetch");
    expect(oauthButton.classList).not.toContain("is-authorized");
    expect(oauthButton.textContent).toContain("settings.models.oauthAuthorize");
  });

  it("switches the authorize button to reauthorize after a provider-auth-status success event", async () => {
    window.codeWave.getModelDirectory = vi.fn(async () => createOAuthDirectory());
    await render();

    const button = document.querySelector<HTMLButtonElement>(".settings-provider-oauth");
    if (!button) throw new Error("OAuth button is missing.");
    expect(button.textContent).toContain("settings.models.oauthAuthorize");

    await click(button);
    expect(authorizeProviderOAuth).toHaveBeenCalledWith({ provider: "openai-codex" });

    const listener = subscribeRuntimeEvents.mock.calls[0]?.[0] as (
      envelope: unknown,
    ) => void;
    if (!listener) throw new Error("Runtime event listener was not subscribed.");
    await act(async () => {
      listener({
        event: { type: "provider-auth-status", provider: "openai-codex", state: "success" },
      });
    });

    expect(button.textContent).toContain("settings.models.oauthReauthorize");
    expect(button.classList).toContain("is-authorized");

    // 授权后 auto-fetch 恢复为正常文案。
    const fetchButton = document.querySelector<HTMLButtonElement>(
      ".settings-provider-fetch:not(.settings-provider-oauth)",
    );
    expect(fetchButton?.textContent).toContain("settings.models.autoFetch");
  });

  it("starts OAuth authorization when auto-fetch is clicked while unauthorized", async () => {
    window.codeWave.getModelDirectory = vi.fn(async () => createOAuthDirectory());
    await render();

    const fetchButton = document.querySelector<HTMLButtonElement>(
      ".settings-provider-fetch:not(.settings-provider-oauth)",
    );
    if (!fetchButton) throw new Error("Provider fetch button is missing.");
    expect(fetchButton.textContent).toContain("settings.models.oauthRequired");

    await click(fetchButton);

    expect(authorizeProviderOAuth).toHaveBeenCalledWith({ provider: "openai-codex" });
    expect(fetchButton.textContent).toContain("settings.models.oauthRequired");
    expect(fetchButton.disabled).toBe(true);
  });
});
