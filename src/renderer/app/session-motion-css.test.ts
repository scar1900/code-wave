import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("session pixel motion contract", () => {
  const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

  it("stamps, blinks, and fills with steps() only", () => {
    expect(css).toMatch(/\[data-enter="true"\]\s*\{[^}]*pixel-stamp 280ms steps\(4, end\) both/);
    expect(css).toMatch(/pixel-stamp-user 280ms steps\(4, end\) both/);
    expect(css).toMatch(/pixel-caret 640ms steps\(2, end\) infinite/);
    expect(css).toMatch(/pixel-dot-0 900ms steps\(3, end\) infinite/);
    expect(css).toMatch(/pixel-gauge-0 980ms steps\(7, end\) infinite/);
    expect(css).toMatch(/pixel-land 160ms steps\(2, end\) both/);
    expect(css).toMatch(/pixel-hit 180ms steps\(3, end\) both/);
    expect(css).not.toMatch(/@keyframes messageIn/);
    expect(css).not.toMatch(/@keyframes thinking-shimmer/);
    expect(css).not.toMatch(/@keyframes thinking-pulse/);
    expect(css).not.toMatch(/@keyframes subagent-spin/);
  });

  it("holds the streaming caret still when motion is reduced", () => {
    const blocks = [
      ...css.matchAll(/@media \(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/g),
    ];
    const motion = blocks.map((match) => match[0]).join("\n");
    expect(motion).toContain("[data-enter=\"true\"]");
    expect(motion).toContain(".pixel-gauge > span");
    expect(motion).toMatch(/\.message\.agent\[data-streaming="true"\] \.message-body::after\s*\{[^}]*animation:\s*none/);
    expect(motion).toMatch(/\.message\.agent\[data-streaming="true"\] \.message-body::after\s*\{[^}]*opacity:\s*1/);
  });
});
