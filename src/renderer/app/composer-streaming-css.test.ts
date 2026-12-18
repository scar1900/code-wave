import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("composer streaming visibility contract", () => {
  const css = readFileSync(resolve(process.cwd(), "src/renderer/app/app.css"), "utf8");

  it("hides only the mode/permission pills while streaming", () => {
    // 生成态隐藏规则只针对 .mode-pills（含 opacity/visibility 隐藏语义）
    expect(css).toMatch(
      /\.composer-inner\[data-streaming="true"\] \.mode-pills\s*\{[\s\S]*?visibility:\s*hidden/,
    );
  });

  it("never targets the composer action row with streaming rules", () => {
    // 底部操作行（模型选择、思考强度、生图开关、上下文/发送）在生成中保持常显：
    // 任何 data-streaming 选择器都不得命中 .composer-actions（含 hover/focus-within/reduced-motion）。
    expect(css).not.toMatch(
      /\.composer-inner\[data-streaming="true"\][^{]*\.composer-actions/,
    );
  });
});
