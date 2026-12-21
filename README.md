**English** | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md)

# ![Code Wave](build/icon-source/32px.png) Code Wave

**One desktop. Multiple models. Parallel coding.**

[![Watch the Code Wave product video](assets/code-wave-promo-poster.png)](assets/code-wave-promo.mp4)

*44-second product introduction · Click the poster to play the MP4.*

Code Wave is a macOS coding agent. Plan with one model, implement with another and review the Git diff next to the conversation. Connect your existing accounts or an OpenAI-compatible endpoint.

macOS 13+ · Apple Silicon · 0.1.0-beta.1 · [MIT](LICENSE)

## Why Code Wave

- Mix providers by role, or override Build and Plan in a single session.
- Fix a bug in a separate workspace while another session develops a feature.
- Review plans, files, diffs and web previews in one window.

## Quick start

Run from source with Node.js 24 and npm. The commands below select the locked arm64 Bun package (requires Bun ≥ 1.3.14). Packaged DMGs include Bun.

~~~sh
git clone https://github.com/scar1900/code-wave.git
cd code-wave
npm ci
export PATH="$PWD/node_modules/@oven/bun-darwin-aarch64/bin:$PATH"
npm run dev
~~~

1. Open **Settings → Models**, add a provider, enter its API key or sign in with OpenAI Codex. Choose an active model and save.
2. Open a local Git project. In **Plan**, ask: “Where is the theme stored? Propose a dark mode toggle and list the files and tests to change.”
3. Request revisions or approve the plan for implementation. Inspect the diff and run the suggested tests.

## Supported providers

| Connection | Providers |
| --- | --- |
| API Key | Anthropic, OpenAI, OpenRouter, Google, DeepSeek, xAI, OpenCode Go |
| API Key | Alibaba Coding Plan, Kimi Code, MiniMax (China), Xiaomi Token Plan (China), Zhipu Coding Plan |
| OAuth | OpenAI Codex |
| Custom endpoint | OpenAI-compatible |

## Model routing

Models and role assignments are shared across projects. Add your models and choose them under **Role routing**. For example, use a fast model for commits and a reasoning model for planning. Availability and costs depend on your plan.

| Role | Example use |
| --- | --- |
| Default | Coding and vision |
| Smol | Quick edits and commits |
| Slow | Complex analysis |
| Plan | Planning and design |
| Task | Parallel subtasks |
| Reviewer | Code review |
| browser-use | Browser tasks |

## Parallel workspaces

When another session is running, start a new one in the same project. Choose an isolated workspace to edit a separate copy or read-only mode to investigate. Review the diff before selecting **Merge changes**. Within a session, up to 3 subagents run concurrently by default (1–16); extra tasks queue.

## More tools

Paste files, folders and images. Resume sessions, archive projects and enable project decision memory. Manage skills in the marketplace or reuse existing skills. Configure MCP servers in `~/.codewave/mcp.json`. Automatic compression thresholds are 60%, 70% or 80%. Optional cache optimization depends on provider support.

## Privacy and permissions

Provider API keys use macOS Keychain. The SDK manages OAuth credentials separately. Prompts, code, attachments and tool results may reach selected providers or external tools. Approval mode asks about selected actions. YOLO skips approval prompts. Workspace isolation is not a security sandbox.

## Development

~~~sh
npm run typecheck
npm run lint
npm test
npm run build
npm run dist
~~~

## Contributing and license

[oh-my-pi](https://github.com/can1357/oh-my-pi) powers the agent loop, tools and compression. Code Wave adds the desktop interface, model directory, workspace coordination and approval UI.

[Contributing](CONTRIBUTING.md) · [Architecture](ARCHITECTURE.md) · [Security](SECURITY.md) · [Release notes](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
