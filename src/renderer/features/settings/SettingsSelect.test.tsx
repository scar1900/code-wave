// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsSelect } from "./SettingsSelect";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const THINKING_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "minimal", label: "Minimal" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
];

describe("SettingsSelect", () => {
  let root: ReactDOM.Root | null = null;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 800);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("anchors the portaled menu to the trigger instead of the window origin", async () => {
    const card = document.createElement("div");
    card.className = "settings-provider-card";
    card.style.overflow = "hidden";
    document.body.appendChild(card);
    const mount = document.createElement("div");
    card.appendChild(mount);
    root = ReactDOM.createRoot(mount);

    act(() => {
      root?.render(
        <SettingsSelect
          value="medium"
          options={THINKING_OPTIONS}
          ariaLabel="thinking"
          onChange={() => {}}
        />,
      );
    });

    const trigger = mount.querySelector<HTMLButtonElement>(".settings-select-trigger");
    if (!trigger) throw new Error("Settings select trigger is missing.");

    trigger.getBoundingClientRect = () =>
      ({
        x: 480,
        y: 220,
        top: 220,
        left: 480,
        bottom: 248,
        right: 600,
        width: 120,
        height: 28,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const menu = document.body.querySelector<HTMLElement>(".settings-select-menu");
    expect(menu).not.toBeNull();
    expect(menu?.parentElement).toBe(document.body);
    expect(card.contains(menu)).toBe(false);
    expect(menu?.style.top).toBe("254px");
    expect(menu?.style.left).toBe("480px");
    expect(menu?.style.minWidth).toBe("120px");
    expect(menu?.querySelectorAll('[role="option"]')).toHaveLength(6);
  });

  it("keeps the menu open when scrolling inside the menu and closes on outside scroll", async () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    root = ReactDOM.createRoot(mount);

    act(() => {
      root?.render(
        <SettingsSelect
          value="medium"
          options={THINKING_OPTIONS}
          ariaLabel="thinking"
          onChange={() => {}}
        />,
      );
    });

    const trigger = mount.querySelector<HTMLButtonElement>(".settings-select-trigger");
    if (!trigger) throw new Error("Settings select trigger is missing.");

    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const menu = document.body.querySelector<HTMLElement>(".settings-select-menu");
    expect(menu).not.toBeNull();

    // Scrolling inside the menu must not close it (wheel over the list).
    await act(async () => {
      menu?.dispatchEvent(new Event("scroll"));
    });
    expect(document.body.querySelector(".settings-select-menu")).not.toBeNull();

    // Scrolling outside the menu still closes it.
    await act(async () => {
      document.body.dispatchEvent(new Event("scroll"));
    });
    expect(document.body.querySelector(".settings-select-menu")).toBeNull();
  });
});
