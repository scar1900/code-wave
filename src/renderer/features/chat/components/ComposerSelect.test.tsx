// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Plus } from "lucide-react";
import { ComposerSelect } from "./ComposerSelect";

describe("ComposerSelect", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("opens a custom menu and selects an option", async () => {
    const onChange = vi.fn();

    await act(async () => {
      root.render(
        <ComposerSelect
          value="a"
          options={[
            { value: "a", label: "Model A" },
            { value: "b", label: "Model B" },
          ]}
          onChange={onChange}
          ariaLabel="Model"
        />,
      );
    });

    const trigger = container.querySelector(".composer-select-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });

    expect(container.querySelector(".composer-select-menu")).not.toBeNull();

    const option = container.querySelector(
      ".composer-select-item:not(.is-active)",
    ) as HTMLButtonElement;
    await act(async () => {
      option.click();
    });

    expect(onChange).toHaveBeenCalledWith("b");
    expect(container.querySelector(".composer-select-menu")).toBeNull();
  });

  it("renders action option with icon and separator, without active state", async () => {
    const onChange = vi.fn();

    await act(async () => {
      root.render(
        <ComposerSelect
          value="a"
          options={[
            { value: "a", label: "A" },
            {
              value: "__action__",
              label: "Add",
              icon: Plus,
              separatorBefore: true,
              kind: "action",
            },
          ]}
          onChange={onChange}
          ariaLabel="Test"
        />,
      );
    });

    const trigger = container.querySelector(".composer-select-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });

    expect(container.querySelector(".composer-select-separator")).not.toBeNull();

    const items = container.querySelectorAll(".composer-select-item");
    expect(items).toHaveLength(2);
    const actionOption = items[1] as HTMLButtonElement;
    expect(actionOption.textContent).toContain("Add");
    expect(actionOption.querySelector("svg")).not.toBeNull();
    expect(actionOption.classList.contains("is-active")).toBe(false);

    await act(async () => {
      actionOption.click();
    });

    expect(onChange).toHaveBeenCalledWith("__action__");
    expect(container.querySelector(".composer-select-menu")).toBeNull();
  });

  it("navigates options with ArrowDown and ArrowUp", async () => {
    const onChange = vi.fn();

    await act(async () => {
      root.render(
        <ComposerSelect
          value="a"
          options={[
            { value: "a", label: "A" },
            { value: "b", label: "B" },
            { value: "c", label: "C" },
          ]}
          onChange={onChange}
          ariaLabel="Test"
        />,
      );
    });

    const trigger = container.querySelector(".composer-select-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });

    const items = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    );
    expect(items).toHaveLength(3);

    // Menu opens with the active option (first) focused
    expect(document.activeElement).toBe(items[0]);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[1]);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[2]);

    // Wraps around to the first option
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[0]);

    // ArrowUp wraps to the last option
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[2]);
  });

  it("selects with Enter key", async () => {
    const onChange = vi.fn();

    await act(async () => {
      root.render(
        <ComposerSelect
          value="a"
          options={[
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ]}
          onChange={onChange}
          ariaLabel="Test"
        />,
      );
    });

    const trigger = container.querySelector(".composer-select-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onChange).toHaveBeenCalledWith("b");
    expect(container.querySelector(".composer-select-menu")).toBeNull();
  });

  it("closes on Escape", async () => {
    const onChange = vi.fn();

    await act(async () => {
      root.render(
        <ComposerSelect
          value="a"
          options={[
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ]}
          onChange={onChange}
          ariaLabel="Test"
        />,
      );
    });

    const trigger = container.querySelector(".composer-select-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });

    expect(container.querySelector(".composer-select-menu")).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(container.querySelector(".composer-select-menu")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("applies className prop to the root element", async () => {
    const onChange = vi.fn();

    await act(async () => {
      root.render(
        <ComposerSelect
          value="a"
          options={[{ value: "a", label: "A" }]}
          onChange={onChange}
          ariaLabel="Test"
          className="custom"
        />,
      );
    });

    const rootElement = container.querySelector(".composer-select.custom");
    expect(rootElement).not.toBeNull();
  });
});
