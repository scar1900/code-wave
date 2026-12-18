import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("chat layout scroll contract", () => {
  it("keeps viewport locked and makes the timeline the primary scrolling region", () => {
    const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

    expect(css).toMatch(/html,\s*body,\s*#root\s*\{[\s\S]*height:\s*100%/);
    expect(css).toMatch(/body\s*\{[\s\S]*overflow:\s*hidden/);
    expect(css).toMatch(/\.app\s*\{[\s\S]*height:\s*100vh[\s\S]*overflow:\s*hidden/);
    expect(css).toMatch(/\.main\s*\{[\s\S]*min-height:\s*0/);
    expect(css).toMatch(/\.timeline\s*\{[\s\S]*overflow-y:\s*auto/);
    expect(css).toMatch(/\.timeline\s*\{[\s\S]*min-height:\s*0/);
    expect(css).toMatch(/\.welcome-stage\s*\{[\s\S]*align-items:\s*center/);
    expect(css).toMatch(/\.chat-stage-body\s*\{[\s\S]*min-height:\s*0/);
    expect(css).toMatch(/\.inspector-pane\s*\{[\s\S]*overflow-y:\s*auto/);
    expect(css).toMatch(/\.inspector\s*\{[\s\S]*overflow:\s*hidden/);
  });
});
