import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function readCssRule(css: string, selector: string) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escapedSelector}\\s*\\{([\\s\\S]*?)\\n\\}`));
  return match?.[1] ?? "";
}

describe("composer select layout contract", () => {
  it("prevents model options from shrinking when the menu is crowded", () => {
    const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

    const menuRule = readCssRule(css, ".composer-select-menu");
    const itemRule = readCssRule(css, ".composer-select-item");

    expect(menuRule).toMatch(/flex-direction:\s*column/);
    expect(menuRule).toMatch(/overflow-y:\s*auto/);
    expect(itemRule).toMatch(/flex-shrink:\s*0/);
  });
});
