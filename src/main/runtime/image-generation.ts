import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GeneratedImage } from "@shared/contracts/ipc";

export const IMAGE_GEN_MODEL = "gpt-image-2";
export const IMAGE_GEN_FALLBACK_MODEL = "gpt-image-1";

export function normalizeImageUrlBase(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(?:chat\/completions|completions|responses|models)$/i, "");
}

type ReferenceImageInput = {
  data: string;
  mimeType: string;
};

type ImageGenerationResponse = {
  data?: Array<{ b64_json?: string; url?: string; mime_type?: string }>;
};

type ModelListResponse = {
  data?: Array<{ id?: string; type?: string }>;
};

const MODEL_LIST_CACHE_TTL_MS = 5 * 60 * 1000;
const modelListCache = new Map<string, { at: number; imageModels: string[] }>();

/** 测试专用：清空 /models 发现缓存 */
export function clearImageModelCacheForTests(): void {
  modelListCache.clear();
}

/**
 * 从供应商 /models 动态发现生图模型（优先 type === "image"，其次 id 含 "image"）。
 * 发现失败（网络错误、非 200、无列表）时返回空数组，静默回退到内置默认链。
 */
async function discoverImageModels(
  baseUrl: string,
  apiKey: string,
): Promise<string[]> {
  const cacheKey = `${baseUrl}${apiKey}`;
  const cached = modelListCache.get(cacheKey);
  if (cached && Date.now() - cached.at < MODEL_LIST_CACHE_TTL_MS) {
    return cached.imageModels;
  }

  let imageModels: string[] = [];
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.ok) {
      const json = (await res.json()) as ModelListResponse;
      imageModels = (json.data ?? [])
        .filter(
          (m): m is { id: string; type?: string } =>
            typeof m?.id === "string" && m.id.length > 0,
        )
        .filter((m) => m.type === "image" || /image/i.test(m.id))
        .map((m) => m.id);
    }
  } catch {
    // 模型发现失败不阻断生图，回退到默认模型链
  }

  modelListCache.set(cacheKey, { at: Date.now(), imageModels });
  return imageModels;
}

/** 解析响应（b64_json / url 回退）并写缓存文件，/images/generations 与 /images/edits 两条路径共用 */
async function handleImageResponse(
  res: Response,
  cacheDir: string,
): Promise<GeneratedImage[]> {
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Image generation failed: ${text}`);
  }

  const json = (await res.json()) as ImageGenerationResponse;
  const item = json.data?.[0];
  if (!item) {
    throw new Error("no image in response");
  }

  let b64 = item.b64_json;
  if (!b64 && item.url) {
    const urlRes = await fetch(item.url);
    b64 = Buffer.from(await urlRes.arrayBuffer()).toString("base64");
  }
  if (!b64) {
    throw new Error("no image in response");
  }

  const mimeType = item.mime_type ?? "image/png";
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  mkdirSync(cacheDir, { recursive: true });
  const cachedPath = join(cacheDir, `codewave-image-${id}.png`);
  writeFileSync(cachedPath, Buffer.from(b64, "base64"));

  return [{ b64, mimeType, cachedPath }];
}

export async function generateImageWithProvider(input: {
  baseUrl: string;
  apiKey: string;
  prompt: string;
  cacheDir: string;
  /** 首选模型（通常是用户当前选中的模型）；400 时沿默认链回退 */
  model?: string;
  referenceImages?: ReferenceImageInput[];
}): Promise<GeneratedImage[]> {
  const baseUrl = normalizeImageUrlBase(input.baseUrl);
  const referenceImages = input.referenceImages ?? [];
  const hasReferences = referenceImages.length > 0;

  async function callModel(model: string): Promise<Response> {
    if (hasReferences) {
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", input.prompt);
      form.append("size", "1024x1024");
      form.append("n", "1");
      referenceImages.forEach((img, i) => {
        const buf = Buffer.from(img.data, "base64");
        form.append("image[]", new Blob([buf], { type: img.mimeType }), `reference-${i}.png`);
      });
      return await fetch(`${baseUrl}/images/edits`, {
        method: "POST",
        // 不手动设置 Content-Type，fetch 会自动带上 multipart boundary
        headers: { Authorization: `Bearer ${input.apiKey}` },
        body: form,
      });
    }

    return await fetch(`${baseUrl}/images/generations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify({
        model,
        prompt: input.prompt,
        n: 1,
        size: "1024x1024",
      }),
    });
  }

  const discovered = await discoverImageModels(baseUrl, input.apiKey);
  const candidates = [
    ...new Set(
      [
        input.model,
        ...discovered,
        IMAGE_GEN_MODEL,
        IMAGE_GEN_FALLBACK_MODEL,
      ].filter((m): m is string => Boolean(m)),
    ),
  ];

  let res = await callModel(candidates[0]);
  for (let i = 1; res.status === 400 && i < candidates.length; i++) {
    res = await callModel(candidates[i]);
  }

  return await handleImageResponse(res, input.cacheDir);
}
