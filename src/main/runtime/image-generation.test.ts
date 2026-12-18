import type * as NodeFs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearImageModelCacheForTests,
  IMAGE_GEN_FALLBACK_MODEL,
  IMAGE_GEN_MODEL,
  generateImageWithProvider,
  normalizeImageUrlBase,
} from "./image-generation";

vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof NodeFs>("node:fs");
  return {
    ...actual,
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
  };
});

describe("normalizeImageUrlBase", () => {
  it("trims and removes trailing slash", () => {
    expect(normalizeImageUrlBase("  https://api.example.com/v1/  ")).toBe(
      "https://api.example.com/v1",
    );
  });

  it("strips /v1/chat/completions suffix preserving /v1", () => {
    expect(
      normalizeImageUrlBase("https://api.example.com/v1/chat/completions"),
    ).toBe("https://api.example.com/v1");
  });

  it("strips /chat/completions suffix (no version)", () => {
    expect(
      normalizeImageUrlBase("https://api.example.com/chat/completions"),
    ).toBe("https://api.example.com");
  });

  it("strips /models suffix preserving /v1", () => {
    expect(normalizeImageUrlBase("https://api.example.com/v1/models")).toBe(
      "https://api.example.com/v1",
    );
  });

  it("is case-insensitive for suffix matching", () => {
    expect(
      normalizeImageUrlBase("https://api.example.com/V1/CHAT/COMPLETIONS"),
    ).toBe("https://api.example.com/V1");
  });

  it("does not strip unrelated paths", () => {
    expect(normalizeImageUrlBase("https://api.example.com/v1/images")).toBe(
      "https://api.example.com/v1/images",
    );
  });
});

describe("generateImageWithProvider", () => {
  const mockFetch = vi.fn();

  const RealBuffer = Buffer;

  type StubResponse = {
    ok: boolean;
    status?: number;
    text?: () => Promise<string>;
    json?: () => Promise<unknown>;
  };

  const okImage = (b64: string): StubResponse => ({
    ok: true,
    json: async () => ({ data: [{ b64_json: b64, mime_type: "image/png" }] }),
  });

  const badModel = (): StubResponse => ({
    ok: false,
    status: 400,
    text: async () => "bad model",
  });

  const modelsList = (
    models: Array<{ id: string; type?: string }>,
  ): StubResponse => ({
    ok: true,
    json: async () => ({ data: models }),
  });

  /**
   * URL 感知的路由 stub：/models 返回模型列表（或拒绝），
   * /images/* 端点按调用顺序消费 generations 队列（最后一个响应重复使用）。
   */
  function stubRoutes(options: {
    models?: StubResponse | Error;
    generations: StubResponse[];
  }) {
    let generationIndex = 0;
    mockFetch.mockImplementation((url: unknown) => {
      const u = String(url);
      if (u.endsWith("/models")) {
        const models = options.models ?? modelsList([]);
        return models instanceof Error
          ? Promise.reject(models)
          : Promise.resolve(models);
      }
      const queue = options.generations;
      const response = queue[Math.min(generationIndex, queue.length - 1)];
      generationIndex += 1;
      return Promise.resolve(response);
    });
  }

  /** 只统计生图端点调用，排除 /models 发现请求 */
  const generationCalls = () =>
    mockFetch.mock.calls.filter(([url]) => String(url).includes("/images/"));

  const modelsCalls = () =>
    mockFetch.mock.calls.filter(([url]) => String(url).endsWith("/models"));

  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
    clearImageModelCacheForTests();
    // 保留真 Buffer 构造函数（vitest 序列化器会执行 `val instanceof Buffer`，
    // 普通对象 stub 会让 instanceof 直接抛 TypeError 使 worker 崩溃），
    // 仅拦截 from(string, "base64") 的解码，避免依赖真实 base64 内容。
    const bufferStub = Object.assign((...args: Parameters<typeof RealBuffer.from>) =>
      (RealBuffer.from as (...a: typeof args) => Buffer)(...args), RealBuffer, {
      from: (data: unknown, encoding?: string) =>
        encoding === "base64"
          ? { toString: () => data }
          : RealBuffer.from(data as string),
    });
    vi.stubGlobal("Buffer", bufferStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    mockFetch.mockReset();
  });

  it("returns image on successful generation", async () => {
    stubRoutes({ generations: [okImage("abc123")] });

    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      b64: "abc123",
      mimeType: "image/png",
    });
    expect(result[0].cachedPath).toContain("temp-image");
    expect(result[0].cachedPath).toContain("codewave-image-");
    expect(result[0].cachedPath).toContain(".png");
  });

  it("falls back to gpt-image-1 on 400 from gpt-image-2", async () => {
    stubRoutes({ generations: [badModel(), okImage("fallback123")] });

    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[0][1].body).model).toBe(IMAGE_GEN_MODEL);
    expect(JSON.parse(calls[1][1].body).model).toBe(IMAGE_GEN_FALLBACK_MODEL);
    expect(result[0].b64).toBe("fallback123");
  });

  it("uses the requested model first and falls back through the default chain on 400", async () => {
    stubRoutes({
      generations: [badModel(), badModel(), okImage("chain123")],
    });

    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
      model: "gpt-image-2.6",
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(3);
    const models = calls.map((call) => JSON.parse(call[1].body).model);
    expect(models).toEqual([
      "gpt-image-2.6",
      IMAGE_GEN_MODEL,
      IMAGE_GEN_FALLBACK_MODEL,
    ]);
    expect(result[0].b64).toBe("chain123");
  });

  it("does not retry the requested model when it matches a default", async () => {
    stubRoutes({ generations: [badModel(), okImage("fallback123")] });

    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
      model: IMAGE_GEN_MODEL,
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(2);
    const models = calls.map((call) => JSON.parse(call[1].body).model);
    expect(models).toEqual([IMAGE_GEN_MODEL, IMAGE_GEN_FALLBACK_MODEL]);
    expect(result[0].b64).toBe("fallback123");
  });

  it("tries discovered image models from /models before built-in defaults", async () => {
    stubRoutes({
      models: modelsList([
        { id: "gpt-6" },
        { id: "gpt-image-2.6", type: "image" },
      ]),
      generations: [badModel(), okImage("discovered123")],
    });

    // 用户选中的是对话模型 gpt-6：400 后应命中发现的 gpt-image-2.6，
    // 而不是内置默认 gpt-image-2
    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
      model: "gpt-6",
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(2);
    const models = calls.map((call) => JSON.parse(call[1].body).model);
    expect(models).toEqual(["gpt-6", "gpt-image-2.6"]);
    expect(result[0].b64).toBe("discovered123");
  });

  it("discovers image models by id when type is absent", async () => {
    stubRoutes({
      models: modelsList([{ id: "gpt-image-2.6" }, { id: "gpt-6" }]),
      generations: [okImage("discovered456")],
    });

    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0][1].body).model).toBe("gpt-image-2.6");
    expect(result[0].b64).toBe("discovered456");
  });

  it("falls back to default chain when /models discovery fails", async () => {
    stubRoutes({
      models: new Error("network down"),
      generations: [okImage("abc123")],
    });

    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0][1].body).model).toBe(IMAGE_GEN_MODEL);
    expect(result[0].b64).toBe("abc123");
  });

  it("caches the /models discovery result across calls", async () => {
    stubRoutes({
      models: modelsList([{ id: "gpt-image-2.6", type: "image" }]),
      generations: [okImage("abc123")],
    });

    const input = {
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
    };
    await generateImageWithProvider(input);
    await generateImageWithProvider(input);

    expect(modelsCalls()).toHaveLength(1);
    expect(generationCalls()).toHaveLength(2);
  });

  it("sends reference images as FormData to /images/edits", async () => {
    stubRoutes({ generations: [okImage("abc123")] });

    await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
      referenceImages: [
        { data: Buffer.from("ref1").toString("base64"), mimeType: "image/png" },
        { data: Buffer.from("ref2").toString("base64"), mimeType: "image/jpeg" },
      ],
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0];
    expect(url).toBe("https://api.example.com/v1/images/edits");
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get("model")).toBe(IMAGE_GEN_MODEL);
    expect(form.get("prompt")).toBe("a cat");
    const images = form.getAll("image[]");
    expect(images).toHaveLength(2);
    expect(images[0]).toBeInstanceOf(Blob);
  });

  it("keeps reference images when falling back to gpt-image-1", async () => {
    stubRoutes({ generations: [badModel(), okImage("fallback123")] });

    const result = await generateImageWithProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      prompt: "a cat",
      cacheDir: "/tmp/temp-image",
      referenceImages: [
        { data: Buffer.from("ref1").toString("base64"), mimeType: "image/png" },
      ],
    });

    const calls = generationCalls();
    expect(calls).toHaveLength(2);
    const [firstUrl, firstInit] = calls[0];
    expect(firstUrl).toBe("https://api.example.com/v1/images/edits");
    expect(firstInit.body).toBeInstanceOf(FormData);
    const firstForm = firstInit.body as FormData;
    expect(firstForm.get("model")).toBe(IMAGE_GEN_MODEL);
    expect(firstForm.getAll("image[]")).toHaveLength(1);

    const [secondUrl, secondInit] = calls[1];
    expect(secondUrl).toBe("https://api.example.com/v1/images/edits");
    expect(secondInit.body).toBeInstanceOf(FormData);
    const secondForm = secondInit.body as FormData;
    expect(secondForm.get("model")).toBe(IMAGE_GEN_FALLBACK_MODEL);
    expect(secondForm.get("prompt")).toBe("a cat");
    expect(secondForm.getAll("image[]")).toHaveLength(1);

    expect(result[0].b64).toBe("fallback123");
  });

  it("throws on non-200 non-400 response", async () => {
    stubRoutes({
      generations: [
        {
          ok: false,
          status: 500,
          text: async () => "server error",
        },
      ],
    });

    await expect(
      generateImageWithProvider({
        baseUrl: "https://api.example.com/v1",
        apiKey: "test-key",
        prompt: "a cat",
        cacheDir: "/tmp/temp-image",
      }),
    ).rejects.toThrow("Image generation failed");
  });
});
