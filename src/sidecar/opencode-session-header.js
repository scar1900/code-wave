// OpenCode Go 的 OpenAI 兼容端点要求每个请求带 `x-opencode-session`，否则 400
// （MissingSessionID）。对话走 Agent 循环时，SDK 用 sessionId 填充
// `compat.promptCacheSessionHeader`。抽取/合并等后台调用走 completeSimple，
// 不带 sessionId，头就丢了。这里在全局 fetch 出口补上同一个头：只对已注册的
// OpenCode Go OpenAI 端点、且请求本身还没有这个头时写入，对话路径原样透传。

const OPENCODE_SESSION_HEADER = "x-opencode-session";
const SESSION_HEADER_MAX_LENGTH = 64;

/** @type {string[]} */
let baseUrls = [];
/** @type {string | undefined} */
let sessionId;
/** @type {string | undefined} */
let fallbackSessionId;

/**
 * 替换当前进程要补头的 OpenCode Go base URL。
 * 只登记带 `promptCacheSessionHeader: x-opencode-session` 的模型端点
 * （OpenAI completions / responses）。Anthropic 路径对话本身不发这个头。
 *
 * @param {readonly string[]} urls
 */
export function setOpencodeGoBaseUrls(urls) {
  const next = [];
  for (const url of urls) {
    if (typeof url !== "string") continue;
    const trimmed = url.trim();
    if (!trimmed) continue;
    if (!next.includes(trimmed)) next.push(trimmed);
  }
  baseUrls = next;
}

/**
 * 后台请求使用的会话 id，与对话 Agent 的 sessionId 相同。
 *
 * @param {string | undefined | null} id
 */
export function setOpencodeGoSessionId(id) {
  sessionId = typeof id === "string" && id.length > 0 ? id : undefined;
}

/** @param {string} id */
export function opencodeSessionHeaderValue(id) {
  const wellFormed = typeof id.toWellFormed === "function" ? id.toWellFormed() : id;
  if (wellFormed.length <= SESSION_HEADER_MAX_LENGTH) return wellFormed;
  if (typeof Bun !== "undefined" && typeof Bun.hash === "function") {
    return `pc_${Bun.hash(wellFormed).toString(36)}`;
  }
  return wellFormed.slice(0, SESSION_HEADER_MAX_LENGTH);
}

function currentHeaderValue() {
  if (sessionId) return opencodeSessionHeaderValue(sessionId);
  if (!fallbackSessionId) {
    fallbackSessionId = crypto.randomUUID();
  }
  return fallbackSessionId;
}

/**
 * @param {string} requestUrl
 * @param {string} baseUrl
 */
function urlStartsWithBase(requestUrl, baseUrl) {
  let request;
  let base;
  try {
    request = new URL(requestUrl);
    base = new URL(baseUrl);
  } catch {
    return false;
  }
  if (request.origin !== base.origin) return false;
  const basePath = base.pathname.replace(/\/+$/, "");
  if (!basePath) return true;
  return request.pathname === basePath || request.pathname.startsWith(`${basePath}/`);
}

/**
 * @param {string} requestUrl
 */
function isOpenAiCompletionPath(requestUrl) {
  let pathname;
  try {
    pathname = new URL(requestUrl).pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
  return pathname.endsWith("/chat/completions") || pathname.endsWith("/responses");
}

/**
 * @param {string} requestUrl
 */
export function requestNeedsOpencodeSessionHeader(requestUrl) {
  if (!requestUrl || baseUrls.length === 0) return false;
  if (!isOpenAiCompletionPath(requestUrl)) return false;
  return baseUrls.some((baseUrl) => urlStartsWithBase(requestUrl, baseUrl));
}

/**
 * @param {RequestInfo | URL} input
 */
function requestUrlOf(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input === "object" && "url" in input && typeof input.url === "string") {
    return input.url;
  }
  return "";
}

/**
 * 需要补头时返回新的 init；否则返回原来的 init。
 *
 * @param {RequestInfo | URL} input
 * @param {RequestInit | undefined} init
 */
export function withOpencodeSessionHeader(input, init) {
  const requestUrl = requestUrlOf(input);
  if (!requestNeedsOpencodeSessionHeader(requestUrl)) return init;

  let headers = init?.headers;
  if (
    headers === undefined &&
    input &&
    typeof input === "object" &&
    "headers" in input &&
    input.headers !== undefined
  ) {
    headers = input.headers;
  }
  const merged = new Headers(headers ?? undefined);
  if (merged.has(OPENCODE_SESSION_HEADER)) return init;
  merged.set(OPENCODE_SESSION_HEADER, currentHeaderValue());
  return { ...(init ?? {}), headers: merged };
}

const originalFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = async (input, init) => {
  try {
    const nextInit = withOpencodeSessionHeader(input, init);
    if (nextInit !== init) {
      return originalFetch(input, nextInit);
    }
  } catch {
    // 探测失败时按原请求发送。
  }
  return originalFetch(input, init);
};
