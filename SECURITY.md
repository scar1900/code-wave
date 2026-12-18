# Reporting a security issue

For the beta, fixes target the latest revision of the main branch. Please do not include sensitive details in public issues, pull requests or discussions.

Use **Security → Report a vulnerability** on this repository if private reporting is available. Otherwise, ask for a private contact channel in a public issue without describing the flaw. Wait for a private channel before sharing any details.

Include the affected version or commit, macOS version, whether you used a packaged build, a minimal reproduction with dummy data, the impact, and any workaround. Remove credentials, local account names, private paths, conversations and proprietary code. If a credential was exposed, revoke it with its provider.

## Running Code Wave

Use trusted projects, model endpoints, extensions and MCP servers. Agents can run commands and edit files with your account's permissions. Approval policies are selective; YOLO skips prompts. A separate Git worktree protects a branch from conflicting edits but is not a security sandbox. Review changes before merging.
