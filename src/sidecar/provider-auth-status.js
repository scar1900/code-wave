import { discoverAuthStorage } from "@oh-my-pi/pi-coding-agent";

const OPENAI_CODEX_PROVIDER = "openai-codex";

// 只查询 openai-codex：OAuth 凭据由 SDK AuthStorage 持久化（SQLite），不进入
// keychain/JSON/广播状态。查询失败时输出 ok:false，主进程侧安全降级为未授权。
try {
  const authStorage = await discoverAuthStorage();
  const hasOAuth = authStorage.hasOAuth(OPENAI_CODEX_PROVIDER);
  process.stdout.write(`${JSON.stringify({ ok: true, hasOAuth })}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exitCode = 1;
}
