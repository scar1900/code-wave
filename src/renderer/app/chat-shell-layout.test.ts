import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("chat shell layout contract", () => {
  it("uses a flex app shell with sidebar and main", () => {
    const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

    expect(css).toMatch(/\.app\s*\{[\s\S]*display:\s*flex/);
    expect(css).toMatch(/\.sidebar\s*\{[\s\S]*width:\s*260px/);
    expect(css).toMatch(/\.main\s*\{[\s\S]*flex:\s*1/);
  });

  it("uses an inspector column for the project panel", () => {
    const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

    expect(css).toMatch(/\.inspector\s*\{[\s\S]*width:\s*640px/);
    expect(css).toMatch(/body\.three-col \.inspector\s*\{[\s\S]*flex:\s*0 0 auto/);
    expect(css).toMatch(/\.rightbar\s*\{[\s\S]*position:\s*absolute/);
    const layout = readFileSync(
      resolve(process.cwd(), "src/renderer/features/navigation/session-column-layout.ts"),
      "utf8",
    );
    expect(layout).toMatch(/RIGHT_INSPECTOR_DEFAULT_WIDTH = 640/);
    expect(layout).toMatch(/RIGHT_INSPECTOR_MIN_WIDTH = 280/);
    expect(layout).toMatch(/CONVERSATION_MIN_WIDTH = 320/);
    expect(layout).toMatch(/LEFT_SIDEBAR_MAX_WIDTH = 320/);
    expect(css).not.toMatch(/\.inspector\s*\{[^}]*width:\s*340px/);
  });

  it("hides non-active shells with the shared hidden utility", () => {
    const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

    expect(css).toMatch(/\.app\.hidden,\s*\n\.settings-shell\.hidden\s*\{[\s\S]*display:\s*none/);
  });
});
