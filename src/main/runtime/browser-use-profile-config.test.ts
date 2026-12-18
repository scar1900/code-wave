import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeBrowserUseProfileConfig } from "./browser-use-profile-config";

describe("writeBrowserUseProfileConfig", () => {
  const dirs: string[] = [];

  const makeDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), "code-wave-browseruse-config-"));
    dirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("seeds all three sections from an empty config dir", async () => {
    const dir = await makeDir();

    await writeBrowserUseProfileConfig(dir, "http://127.0.0.1:9333");

    const config = JSON.parse(
      await readFile(join(dir, "config.json"), "utf8"),
    ) as {
      browser_profile: Record<string, Record<string, unknown>>;
      llm: Record<string, Record<string, unknown>>;
      agent: Record<string, Record<string, unknown>>;
    };

    expect(Object.keys(config.browser_profile)).toHaveLength(1);
    const profiles = Object.values(config.browser_profile);
    expect(profiles.filter((p) => p.default === true)).toHaveLength(1);
    expect(profiles[0].cdp_url).toBe("http://127.0.0.1:9333");
    expect(typeof profiles[0].id).toBe("string");
    expect(typeof profiles[0].created_at).toBe("string");

    expect(Object.keys(config.llm)).toHaveLength(1);
    const llmEntry = Object.values(config.llm)[0];
    expect(llmEntry.default).toBe(true);
    expect(llmEntry).not.toHaveProperty("api_key");

    expect(Object.keys(config.agent)).toHaveLength(1);
    expect(Object.values(config.agent)[0].default).toBe(true);
  });

  it("repairs a polluted browser-use config without losing fields", async () => {
    const dir = await makeDir();
    const profileId = "11111111-1111-4111-8111-111111111111";
    const llmId = "22222222-2222-4222-8222-222222222222";
    const agentId = "33333333-3333-4333-8333-333333333333";
    await writeFile(
      join(dir, "config.json"),
      JSON.stringify({
        browser_profile: {
          [profileId]: {
            id: profileId,
            default: true,
            created_at: "2026-09-22T07:10:53.629422",
            headless: false,
            user_data_dir: null,
            allowed_domains: null,
            downloads_path: null,
          },
        },
        llm: {
          [llmId]: {
            id: llmId,
            default: true,
            created_at: "2026-09-22T07:10:53.629422",
            api_key: "your-openai-api-key-here",
            model: "gpt-4.1-mini",
            temperature: null,
            max_tokens: null,
          },
        },
        agent: {
          [agentId]: {
            id: agentId,
            default: true,
            created_at: "2026-09-22T07:10:53.629422",
            max_steps: null,
            use_vision: null,
            system_prompt: null,
          },
        },
      }),
      "utf8",
    );

    await writeBrowserUseProfileConfig(dir, "http://127.0.0.1:9333");

    const config = JSON.parse(
      await readFile(join(dir, "config.json"), "utf8"),
    ) as {
      browser_profile: Record<string, Record<string, unknown>>;
      llm: Record<string, Record<string, unknown>>;
      agent: Record<string, Record<string, unknown>>;
    };

    expect(config.browser_profile[profileId].cdp_url).toBe("http://127.0.0.1:9333");
    expect(config.browser_profile[profileId].headless).toBe(false);
    expect(config.browser_profile[profileId].user_data_dir).toBeNull();

    const llmEntry = config.llm[llmId];
    expect(llmEntry).not.toHaveProperty("api_key");
    expect(llmEntry.model).toBe("gpt-4.1-mini");
    expect(llmEntry.temperature).toBeNull();

    expect(config.agent[agentId]).toEqual({
      id: agentId,
      default: true,
      created_at: "2026-09-22T07:10:53.629422",
      max_steps: null,
      use_vision: null,
      system_prompt: null,
    });
  });

  it("preserves a user-configured api_key in the default llm entry", async () => {
    const dir = await makeDir();
    const llmId = "22222222-2222-4222-8222-222222222222";
    await writeFile(
      join(dir, "config.json"),
      JSON.stringify({
        browser_profile: {},
        llm: {
          [llmId]: {
            id: llmId,
            default: true,
            created_at: "2026-09-22T07:10:53.629422",
            api_key: "sk-real-user-key",
            model: "gpt-4.1-mini",
          },
        },
        agent: {},
      }),
      "utf8",
    );

    await writeBrowserUseProfileConfig(dir, "http://127.0.0.1:9333");

    const config = JSON.parse(
      await readFile(join(dir, "config.json"), "utf8"),
    ) as {
      llm: Record<string, Record<string, unknown>>;
    };

    expect(config.llm[llmId].api_key).toBe("sk-real-user-key");
    expect(config.llm[llmId].model).toBe("gpt-4.1-mini");
  });

  it("recovers from a corrupted config.json with a valid three-section config", async () => {
    const dir = await makeDir();
    await writeFile(join(dir, "config.json"), "{not json", "utf8");

    await writeBrowserUseProfileConfig(dir, "http://127.0.0.1:9333");

    const config = JSON.parse(
      await readFile(join(dir, "config.json"), "utf8"),
    ) as {
      browser_profile: Record<string, Record<string, unknown>>;
      llm: Record<string, Record<string, unknown>>;
      agent: Record<string, Record<string, unknown>>;
    };

    expect(Object.values(config.browser_profile)[0].cdp_url).toBe("http://127.0.0.1:9333");
    expect(Object.values(config.llm)[0].default).toBe(true);
    expect(Object.values(config.agent)[0].default).toBe(true);
  });
});
