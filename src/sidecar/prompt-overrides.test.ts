import { describe, expect, it, vi } from "vitest";
import { getPromptOverrides } from "./prompt-overrides.js";
import type { getPromptOverrides as GetPromptOverridesFn } from "./prompt-overrides.js";

describe("getPromptOverrides", () => {
  it("returns an object with default, plan, and orchestrate keys", () => {
    const overrides = getPromptOverrides();

    expect(overrides).toHaveProperty("default");
    expect(overrides).toHaveProperty("plan");
    expect(overrides).toHaveProperty("orchestrate");
  });

  it("returns default.appendSystemPrompt as a non-empty string", () => {
    const text = getPromptOverrides().default?.appendSystemPrompt;

    expect(typeof text).toBe("string");
    expect(text!.length).toBeGreaterThan(0);
  });

  it("default.appendSystemPrompt contains anti-hallucination grounding directives", () => {
    const text = getPromptOverrides().default?.appendSystemPrompt ?? "";

    // Compaction summary grounding: LLM must distinguish system-injected
    // summaries from user statements
    expect(text).toContain("compaction summaries");
    expect(text).toContain("Another language model started to solve this problem");
    expect(text).toContain("NOT user statements");

    // Branch summary grounding: LLM must not hallucinate that user performed
    // rewind/checkpoint when a branch summary is injected
    expect(text).toContain("summary of a branch");
    expect(text).toContain("Do not claim the user");

    // Tool result memory directive (Claude Code's SUMMARIZE_TOOL_RESULTS equivalent)
    expect(text).toContain("write down the key facts");
    expect(text).toContain("cleared or compressed");

    // False-claims mitigation for verification
    expect(text).toContain("Never claim a test passed");
    expect(text).toContain("did not run a verification step");
  });

  it("default.appendSystemPrompt identifies Code Wave without exposing its underlying runtime", () => {
    const text = getPromptOverrides().default?.appendSystemPrompt ?? "";

    expect(text).toContain("You are Code Wave, a desktop coding assistant.");
    expect(text).toContain("oh-my-pi");
    expect(text).toContain(".omp");
    expect(text).toContain("PI_CONFIG_DIR");
    expect(text).toContain("Never claim that Code Wave implements a capability");
  });

  it("default.appendSystemPrompt contains progress-policy block with NOT prohibit phrasing", () => {
    const text = getPromptOverrides().default?.appendSystemPrompt ?? "";

    expect(text).toContain("code-wave-progress-policy");
    expect(text).toContain("NOT prohibit");
    expect(text).toContain("substantive progress signal");
    expect(text).toContain("one-line progress note");
  });

  it("plan.steer clarifies that intermediate progress does NOT end your turn", () => {
    const text = getPromptOverrides().plan?.steer ?? "";

    expect(text).toContain("does NOT end your turn");
    expect(text).toContain("does NOT prohibit");
    expect(text).toContain("intermediate progress output");
  });

  it("returns plan.steer as a non-empty string", () => {
    const text = getPromptOverrides().plan?.steer;

    expect(typeof text).toBe("string");
    expect(text!.length).toBeGreaterThan(0);
  });

  it("plan.steer is self-contained about plan-mode survival across compaction", () => {
    const text = getPromptOverrides().plan?.steer ?? "";

    expect(text).toContain("stays active");
    expect(text).toContain("compaction summary NEVER ends plan mode");
    expect(text).toContain("Read-only exploration");
    expect(text).toContain("Do NOT start implementing");
  });

  it("returns orchestrate.steer as a non-empty string", () => {
    const text = getPromptOverrides().orchestrate?.steer;

    expect(typeof text).toBe("string");
    expect(text!.length).toBeGreaterThan(0);
  });

  it("returns subagentChangedFiles.contract with the code-wave-changed-files block", () => {
    const contract = getPromptOverrides().subagentChangedFiles?.contract ?? "";

    expect(contract.length).toBeGreaterThan(0);
    expect(contract).toContain("<code-wave-changed-files>");
    expect(contract).toContain("</code-wave-changed-files>");
    expect(contract).toContain("相对工作区路径");
  });

  it("returns subagentConcurrency.steer with a {{max}} placeholder", () => {
    const text = getPromptOverrides().subagentConcurrency?.steer ?? "";

    expect(text.length).toBeGreaterThan(0);
    expect(text).toContain("{{max}}");
    expect(text).toContain("<code-wave-subagent-concurrency>");
  });

  it("caches the result - second call returns the same object", () => {
    const first = getPromptOverrides();
    const second = getPromptOverrides();

    expect(second).toBe(first);
  });

  it("degrades to empty object when JSON read fails", async () => {
    // vi.doMock + dynamic import: must reload the module boundary so the
    // mocked node:fs takes effect before prompt-overrides.js captures it.
    vi.resetModules();
    vi.doMock("node:fs", () => ({
      readFileSync: () => {
        throw new Error("ENOENT");
      },
    }));

    const mod = (await import("./prompt-overrides.js")) as {
      getPromptOverrides: typeof GetPromptOverridesFn;
    };
    const overrides = mod.getPromptOverrides();

    expect(overrides).toEqual({});
    expect(overrides.default?.appendSystemPrompt).toBeUndefined();
    expect(overrides.plan?.steer).toBeUndefined();

    vi.doUnmock("node:fs");
    vi.resetModules();
  });
});
