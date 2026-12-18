---
name: browser-operations
description: Rules for reading and operating Code Wave's built-in browser from the current session.
---

# Browser Operations

- Code Wave's built-in browser renders on Electron's CDP endpoint (`http://127.0.0.1:9333`). A web page opened in the right sidebar / fullscreen preview IS one page target on that endpoint. There is no second browser.
- Prefer a site's dedicated MCP when one is enabled (e.g. figma) over generic browser control.
- To read or operate the built-in browser, the ONLY path is the built-in `browser-use` MCP:
  1. `browser_list_tabs` — list tabs; find the one whose URL matches the page open in the sidebar.
  2. `browser_switch_tab` — focus that tab.
  3. `browser_get_state` — read it.
  4. `browser_navigate` / `browser_click` / `browser_type` / `browser_scroll` to act.
  5. `browser_get_state` again to verify the result.
- Never open a new tab or window on this CDP endpoint (`new_tab: false`) — a new target on the Electron endpoint pops up a real Electron window. Never operate on non-preview targets (the app's own UI target).
- Never let browser-use launch its own browser. If `browser_list_tabs` returns tabs that clearly do NOT belong to the built-in browser (e.g. a standalone Chrome default page or another profile's pages), the CDP attach config is broken: STOP, report this to the user, and do not continue.
- If the browser-use tools are not in the tool list yet (first connection can be slow while uvx warms up), tell the user to wait a moment. Do NOT fall back to hand-rolling CDP WebSocket calls via bash/curl.
- Long autonomous chains may use `retry_with_browser_use_agent` (requires the browserUse route model configured; without it that tool reports no API key — fall back to stepwise direct tools).
