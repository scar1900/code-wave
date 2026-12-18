# How Code Wave runs a task

The desktop UI and its privileged operations communicate through a typed bridge. Start with [the shared IPC contract](src/shared/contracts/ipc.ts) for channel names, payloads, approval events and runtime state.

1. **Renderer** — React and Zustand under [src/renderer](src/renderer) keep the composer, sessions, inspector, settings and marketplace in sync. The renderer uses the preload API and never imports Electron or the agent SDK.
2. **Preload** — [src/preload/index.ts](src/preload/index.ts) exposes window.codeWave. Keep channel mappings narrow and typed. The main process registers handlers before creating a window.
3. **Main** — [src/main/index.ts](src/main/index.ts) composes platform services, provider configuration and session management. SessionRuntimeRegistry associates runtime handles with windows. AgentRuntimeAdapter launches a Bun child and exchanges newline-delimited JSON requests, responses and events. Keep filesystem, process and Keychain operations behind the appropriate main-process boundaries.
4. **Agent runtime** — [src/sidecar](src/sidecar) builds SDK sessions, translates streaming events, applies routing and approval policy, and coordinates subagents. The [market worker](src/market-worker) is a separate Bun entry point for extension discovery and management. The [build configuration](electron.vite.config.ts) emits both entry points for packaging.

## Configuration and workspace ownership

The model directory and role assignments are global. Runtime configuration lives in runtime-config.json under Electron userData. Provider API keys use macOS Keychain; SDK AuthStorage handles OAuth. Neither belongs in broadcast event payloads. Session Build and Plan overrides affect that session. Follow [provider types](src/shared/types/provider.ts) and [role expansion](src/sidecar/role-routing.ts) to trace a selection into the SDK.

Opening another session may require choosing read-only access or an isolated working copy. SessionIsolationManager, workspace preflight and write locks coordinate access; inspect the diff before merging. Files, conversation history and approval decisions have different lifetimes. Exercise restoration, cancellation and switching sessions when changing event delivery.

## Changing a cross-process feature

Update the shared contract first, then preload, owned IPC handlers, sidecar event translation and renderer reducers as applicable. Cover malformed results, cancellation and window ownership. For new aliases, update TypeScript, Electron Vite and Vitest together. See [contributor checks](CONTRIBUTING.md).
