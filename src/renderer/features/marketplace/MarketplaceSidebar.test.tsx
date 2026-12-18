// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { MarketplaceSidebar } from "./MarketplaceSidebar";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("MarketplaceSidebar", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useUiPreferencesStore.setState({
      locale: "en-US",
      view: "marketplace",
      lastProjectId: undefined,
      composerApprovalPolicy: "approval",
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("submits a trimmed source from the inline add control", async () => {
    const onAddMarketplace = vi.fn();

    await act(async () => {
      root.render(
        <MarketplaceSidebar
          marketplaces={[]}
          isLoading={false}
          onBack={() => {}}
          onAddMarketplace={onAddMarketplace}
          onRemoveMarketplace={() => {}}
        />,
      );
    });

    const addButton = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Add source"),
    ) as HTMLButtonElement | undefined;

    expect(addButton).toBeDefined();

    await act(async () => {
      addButton?.click();
    });

    const input = container.querySelector("input") as HTMLInputElement | null;
    expect(input).not.toBeNull();

    await act(async () => {
      if (!input) return;
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      );
      descriptor?.set?.call(input, "  owner/repo  ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const confirmButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button !== addButton && button.getAttribute("aria-label") === "Confirm",
    ) as HTMLButtonElement | undefined;

    expect(confirmButton).toBeDefined();

    await act(async () => {
      confirmButton?.click();
    });

    expect(onAddMarketplace).toHaveBeenCalledWith("owner/repo");
  });
});
