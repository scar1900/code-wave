import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("pixel theme token contract (brand-spec §2.1)", () => {
  const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

  const lightPalette = css.match(/:root\s*\{([^}]+)\}/)?.[1] ?? "";
  const darkPalette = css.match(/:root\[data-theme="dark"\]\s*\{([^}]+)\}/)?.[1] ?? "";

  const lightTokens: ReadonlyArray<[string, string]> = [
    ["--bg", "#f4f7fb"],
    ["--rail", "#e7eff5"],
    ["--surface", "#ffffff"],
    ["--surface-2", "#edf3f9"],
    ["--fg", "#15223b"],
    ["--fg-2", "#293956"],
    ["--muted", "#485b73"],
    ["--meta", "#50647c"],
    ["--border", "#b6c7d8"],
    ["--border-soft", "#d7e1ec"],
    ["--border-strong", "#546783"],
    ["--accent", "#006860"],
    ["--accent-on", "#ffffff"],
    ["--accent-hover", "#005a54"],
    ["--accent-active", "#004942"],
    ["--accent-soft", "#d0f2e9"],
    ["--success", "#137047"],
    ["--success-soft", "#d7f4df"],
    ["--warn", "#90500d"],
    ["--warn-soft", "#ffebc7"],
    ["--danger", "#b83149"],
    ["--danger-soft", "#ffe4ea"],
    ["--violet", "#6545ae"],
    ["--violet-soft", "#ece5ff"],
    ["--ink", "#879bb1"],
    ["--glint", "#ffffff"],
  ];

  it.each(lightTokens)("light %s is %s", (token, value) => {
    expect(lightPalette).toMatch(new RegExp(`${token}:\\s*${value};`));
  });

  const darkTokens: ReadonlyArray<[string, string]> = [
    ["--bg", "#111521"],
    ["--rail", "#171c2b"],
    ["--surface", "#1c2335"],
    ["--surface-2", "#242e44"],
    ["--fg", "#eaf0ff"],
    ["--fg-2", "#d3dcee"],
    ["--muted", "#acbad2"],
    ["--meta", "#9babc5"],
    ["--border", "#36425d"],
    ["--border-soft", "#293349"],
    ["--border-strong", "#627597"],
    ["--accent", "#65f4d2"],
    ["--accent-on", "#0a2529"],
    ["--accent-hover", "#9dffe7"],
    ["--accent-active", "#44d0b8"],
    ["--accent-soft", "#193c40"],
    ["--success", "#89e9a8"],
    ["--success-soft", "#16362f"],
    ["--warn", "#ffc47f"],
    ["--warn-soft", "#443323"],
    ["--danger", "#ff8d99"],
    ["--danger-soft", "#432537"],
    ["--violet", "#c5abff"],
    ["--violet-soft", "#322c50"],
    ["--ink", "#080c17"],
    ["--glint", "#40506b"],
  ];

  it.each(darkTokens)("dark %s is %s", (token, value) => {
    expect(darkPalette).toMatch(new RegExp(`${token}:\\s*${value};`));
  });

  it("zeroes all radii for the pixel geometry", () => {
    for (const radius of ["--radius-sm", "--radius-md", "--radius-lg", "--radius-pill"]) {
      expect(css).toMatch(new RegExp(`${radius}:\\s*0;`));
    }
  });

  it("declares pixel-specific tokens", () => {
    expect(css).toMatch(/--font-pixel:\s*"Silkscreen",\s*var\(--font-mono\);/);
    expect(css).toMatch(/--bevel-raised:\s*inset 2px 2px 0 0/);
    expect(css).toMatch(/--bevel-sunken:\s*inset 2px 2px 0 0/);
    expect(css).toMatch(/--shadow-raised:\s*3px 3px 0 0/);
    expect(css).toMatch(/--shadow-overlay:\s*5px 5px 0 0/);
    expect(css).toMatch(/--dither-bg:\s*repeating-conic-gradient/);
  });

  it("renders body text antialiased and keeps 1-bit rendering only for pixel-font labels", () => {
    const bodyRule = css.match(/\nbody\s*\{[\s\S]*?\}/)?.[0] ?? "";
    expect(bodyRule).toContain("-webkit-font-smoothing: antialiased");
    expect(bodyRule).not.toContain("-webkit-font-smoothing: none");

    for (const selector of [
      ".brand-name",
      ".pill",
      ".marketplace-sidebar-eyebrow",
      ".settings-panel-eyebrow",
      ".file-modal-foot kbd",
    ]) {
      expect(css).toContain(selector);
    }
    const pixelRule = css.match(/\.brand-name,[\s\S]*?-webkit-font-smoothing:\s*none;[\s\S]*?\}/)?.[0] ?? "";
    expect(pixelRule).toContain(".file-modal-foot kbd");
  });

  it("includes a CJK fallback in the body and mono font stacks", () => {
    expect(css).toMatch(/--font-ui:[^;]*"PingFang SC"/);
    expect(css).toMatch(/--font-mono:[^;]*"PingFang SC"/);
  });

  it("bans non-pixel primitives (brand-spec §9)", () => {
    expect(css).not.toMatch(/border-radius:\s*(?:[1-9][0-9]*(?:\.[0-9]+)?(?:px|rem|em)|50%)/);
    expect(css).not.toContain("backdrop-filter");
    expect(css).not.toContain("cubic-bezier");
    expect(css).not.toContain("color-mix(");
    expect(css).not.toMatch(/transition[^;{}]*\bease\b/);
  });

  it("no longer contains the old ocean palettes", () => {
    for (const stale of [
      "#2a6f2d",
      "#235d26",
      "#1c4c1f",
      "#7ad07b",
      "#4fae52",
      "#d7e6cf",
      "#0ea5e9",
      "#8fb4c6",
      "#0c1117",
    ]) {
      expect(css).not.toContain(stale);
    }
  });
});
