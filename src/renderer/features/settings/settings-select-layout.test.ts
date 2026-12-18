import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function readCssRule(css: string, selector: string) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [
    ...css.matchAll(new RegExp(`${escapedSelector}\\s*\\{([\\s\\S]*?)\\n\\}`, "g")),
  ];
  return matches.at(-1)?.[1] ?? "";
}

describe("settings select layout contract", () => {
  it("keeps provider cards from clipping thinking-level menus", () => {
    const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

    expect(readCssRule(css, ".settings-provider-card")).toMatch(/overflow:\s*visible/);
    expect(readCssRule(css, ".settings-model-table")).toMatch(/overflow:\s*visible/);
    expect(readCssRule(css, ".settings-select-menu")).toMatch(/position:\s*fixed/);
    expect(readCssRule(css, ".settings-select-menu")).toMatch(/z-index:\s*9999/);
    expect(readCssRule(css, ".settings-select-menu")).toMatch(/overscroll-behavior:\s*contain/);
    expect(readCssRule(css, ".settings-select-menu")).not.toMatch(/min-width:\s*100%/);
  });
});
