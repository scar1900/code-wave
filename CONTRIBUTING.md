# Contributing to Code Wave

Start with a small reproducible example or describe the workflow you want to improve. Use [private reporting](SECURITY.md) for security issues. Discuss large changes or new dependencies before opening a pull request.

## Local setup

Use an Apple Silicon Mac, Node.js 24 (see [.nvmrc](.nvmrc)), npm and Bun 1.3.14 or newer. Run the following from the repository root:

~~~sh
npm ci
export PATH="$PWD/node_modules/@oven/bun-darwin-aarch64/bin:$PATH"
bun --version
npm run dev
~~~

The PATH line selects the same Bun version used for packaging, for this shell only. Configure a provider in Settings to try a real task; automated checks do not need personal model credentials. Use a throwaway Git repository for manual tests.

## Before opening a pull request

~~~sh
npm run typecheck
npm run lint
npm test
npm run build
~~~

Run a focused test with `npm test -- src/sidecar/role-routing.test.ts`. For inspector changes run `npm run test:project-inspector-electron` from a graphical macOS session. To build a local DMG use `npm run dist`; this cleans previous package artifacts in release/. Never commit signing material or generated binaries.

Read the [architecture](ARCHITECTURE.md) before changing process boundaries. Keep patches focused. Include a regression test for a bug, update all four README languages when changing setup or published capabilities, and describe what you tested. Use sanitized screenshots for UI changes. Contributions are submitted under the [MIT license](LICENSE).
