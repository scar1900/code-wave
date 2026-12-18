import { loginOpenAICodex } from "@oh-my-pi/pi-ai/registry/oauth/openai-codex";

const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Run the interactive OAuth authorization flow for a model provider
 * (currently openai-codex via the SDK AuthStorage). Mirrors
 * `runMcpServerAuth`'s contract: emits `provider-auth-status` events
 * (started → browser-open → exchanging → success) and throws on failure so
 * the caller emits the `error` event.
 *
 * Code Wave has no terminal to paste an authorization code into, but the
 * SDK's `AuthStorage.login` starts a manual-code-input leg that races the
 * loopback browser callback for openai-codex (a paste-code provider). If the
 * manual leg is parked on a never-settling promise and the browser callback
 * wins, `Promise.race([callbackPromise, manualPromise])` keeps the manual
 * promise alive and `login` never resolves, so credentials are never stored.
 * Pass a cancellable `onManualCodeInput` instead: abort it as soon as the
 * browser flow settles so `login` can return and persist the credential.
 */
export async function runProviderOAuthAuthorization(provider, ctx) {
  const { authStorage, emit } = ctx;
  const log = (stage, extra = "") => {
    const suffix = extra ? ` ${extra}` : "";
    process.stderr.write(`[provider-auth:${provider}] ${stage}${suffix}\n`);
  };

  log("start");
  if (!authStorage) throw new Error("Auth storage not available");
  if (provider !== "openai-codex") {
    throw new Error(`Unsupported OAuth provider: ${provider}`);
  }

  emit({ type: "provider-auth-status", provider, state: "started" });

  const manualInputController = new AbortController();
  const onManualCodeInput = () =>
    new Promise((_, reject) => {
      manualInputController.signal.addEventListener(
        "abort",
        () => reject(new Error("manual input cancelled")),
        { once: true },
      );
    });

  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort(new Error("Authorization timed out"));
  }, AUTH_TIMEOUT_MS);

  try {
    // 直接调用 SDK 的 Codex 浏览器登录函数，绕过 AuthStorage.login 的
    // paste-code 手动输入分支（registry 的 eager 图会让 dev 下的 Vite 解析
    // SDK .md 提示文件失败，导致浏览器还没打开就报授权失败）。凭据落盘仍
    // 交给 AuthStorage 的公共 API，刷新逻辑不变。
    const credentials = await loginOpenAICodex({
      onAuth: (info) => {
        emit({
          type: "provider-auth-status",
          provider,
          state: "browser-open",
          url: info.launchUrl ?? info.url,
        });
      },
      onProgress: (message) => {
        emit({ type: "provider-auth-status", provider, state: "exchanging", detail: message });
      },
      onManualCodeInput,
      signal: controller.signal,
    });
    await authStorage.set(provider, { type: "oauth", ...credentials, authorizedAt: Date.now() });
    log("oauth flow completed");
    emit({
      type: "provider-auth-status",
      provider,
      state: "success",
      detail: "Authorization complete",
    });
  } catch (error) {
    const detail = controller.signal.aborted
      ? "Authorization timed out"
      : error instanceof Error
        ? error.message
        : String(error);
    log(`FAILED: ${detail}`);
    throw new Error(detail, { cause: error });
  } finally {
    clearTimeout(timeout);
    manualInputController.abort();
  }
}
