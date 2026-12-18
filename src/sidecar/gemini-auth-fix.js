// Google 的 generativelanguage API 会把 `Authorization` 头当作 OAuth2 凭据
// 校验;API key 必须走 `x-goog-api-key`。上游运行时会按 provider 给所有
// LLM 请求统一注入 `Authorization: Bearer <apiKey>`(对 OpenAI 兼容端点
// 正确),叠加在 Gemini 请求上会被 Google 以 401
// "API keys are not supported by this API" 拒绝。
// 这里在全局 fetch 出口对 Gemini 请求剥离多余的 Authorization,保留
// x-goog-api-key,其余请求原样透传。
// 判据:请求带 `x-goog-api-key` 即视为 Gemini 请求(该头只用于 Google
// API,与 host 无关,自定义 baseUrl/网关也能命中)。
const originalFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = async (input, init) => {
  try {
    let headers = init?.headers;
    if (
      headers === undefined &&
      input &&
      typeof input === "object" &&
      input.headers !== undefined
    ) {
      headers = input.headers;
    }
    if (headers != null) {
      const merged = new Headers(headers);
      if (merged.has("x-goog-api-key") && merged.has("authorization")) {
        merged.delete("authorization");
        init = { ...(init ?? {}), headers: merged };
      }
    }
  } catch {
    // 任何探测失败都不影响请求本身。
  }
  return originalFetch(input, init);
};
