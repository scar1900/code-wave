import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

function ruleBlock(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
}

describe("session context menu layout contract", () => {
  it("positions the runtime context menu fixed above app content", () => {
    const block = ruleBlock(".ctx-menu");
    expect(block).toMatch(/position:\s*fixed/);
    expect(block).toMatch(/z-index:\s*120/);
  });

  it("keeps the modal stage above the context menu", () => {
    expect(ruleBlock(".modal-stage")).toMatch(/z-index:\s*130/);
  });

  it("highlights keyboard-focused menu items like hovered ones", () => {
    expect(css).toMatch(/\.ctx-menu-item:hover,\s*\.ctx-menu-item:focus-visible\s*\{/);
  });

  it("truncates long injected session names with ellipsis", () => {
    const block = ruleBlock(".injected-item .name");
    expect(block).toMatch(/white-space:\s*nowrap/);
    expect(block).toMatch(/overflow:\s*hidden/);
    expect(block).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("defines float and modal shadows as pixel hard-offset overlays for both themes", () => {
    const [light, dark] = css.split(':root[data-theme="dark"]');
    expect(light).toMatch(/--shadow-float:\s*var\(--shadow-overlay\)/);
    expect(light).toMatch(/--shadow-modal:\s*var\(--shadow-overlay\)/);
    expect(light).toMatch(/--shadow-overlay:\s*5px 5px 0 0 var\(--ink\), 8px 8px 0 0/);
    expect(css).toMatch(/--shadow-float:\s*var\(--shadow-overlay\)/);
    expect(css).toMatch(/--shadow-modal:\s*var\(--shadow-overlay\)/);
    expect(dark).toMatch(/--ink:\s*#080c17/);
  });

  it("disables menu entrance and spinner animations under reduced motion", () => {
    const media = css.match(/@media \(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/);
    expect(media).not.toBeNull();
    expect(media?.[0]).toContain(".ctx-menu");
    expect(media?.[0]).toMatch(/animation:\s*none/);
    expect(media?.[0]).toContain(".injected-item .spinner");
  });
});
