# Release notes

## 0.1.0-beta.1 — Unreleased

This first public beta targets Apple Silicon Macs running macOS 13 or later. Bring a provider account or an OpenAI-compatible endpoint. Usage and limits depend on the provider.

- Choose models by role and override Build and Plan in a session. Up to three subagents run concurrently by default, configurable from 1 to 16.
- Plan changes before execution, start a read-only or isolated session when working in parallel, and review the diff before merging.
- Paste images, files and folders into the composer. Inspect files, preview web pages, and manage skills and MCP integrations.
- Resume sessions and archive projects from the desktop.

### Trying the beta

Follow the [source setup](CONTRIBUTING.md). Packaged arm64 DMGs include Bun. Intel Macs, Windows and Linux are outside this beta. Availability of image generation, vision and other model features varies. Use a disposable repository to try your first change and read [permissions and reporting](SECURITY.md).
