# Code Wave development guide

Read [ARCHITECTURE.md](ARCHITECTURE.md) and [CONTRIBUTING.md](CONTRIBUTING.md) first. Code Wave is a macOS arm64 Electron app with a global model directory, parallel sessions, isolated workspaces, a project inspector and an extension marketplace.

- Use Node.js 24, npm ci and Bun >= 1.3.14. Select the packaged Bun for local runs as described in CONTRIBUTING.md. npm run dev starts Electron Vite.
- Keep the renderer behind window.codeWave; map new IPC channels in the shared contract, preload and main. Validate the owning window for runtime operations. Keep secrets out of renderer broadcasts, JSON configuration and logs.
- Route agent SDK work through the Bun sidecar. Keep the market worker separate. Preserve JavaScript entry points and the typed shared helpers. Keep platform-specific process and credential handling in the main platform layer.
- Run focused Vitest tests before npm run typecheck, npm run lint, npm test and npm run build. Vitest discovers src/**/*.test.ts and src/**/*.test.tsx; some renderer suites use jsdom. Include a regression test for behavioral fixes.
- Do not commit build/bin/bun, packaged applications, signing credentials or local agent state. npm run dist stages Bun and cleans previous release artifacts.

## Design Files
`code-wave-ui/` 目录下是 UI 设计稿（HTML 原型 + brand-spec.md），不是源代码。不要基于此目录中的文件做代码修改或把 agent 的路由/查找指向这里。
