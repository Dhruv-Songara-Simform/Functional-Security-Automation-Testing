---
name: browser-session-management
description: Open, verify, share and close the one browser session that the engine and Playwright MCP use. Use before calling any Playwright MCP tool, or when the browser connection fails.
---

# Browser session management

## Purpose

Keep all work in one local Chromium session. `src/browser/browser-session-manager.ts` owns it, and everything else attaches over CDP on this computer. No API key is needed.

## When to use it

Before using Playwright MCP, when several stages should share a login, or when a tool reports a connection error.

## Required inputs

- None. Add `--headed` to see the window.

## Steps

1. Open: `npm run session -- start`.
2. Verify: `npm run session -- verify`. It must print `"consistent":true`.
3. Use Playwright MCP tools and stage commands. Both now act in this session, and stage commands leave it open.
4. If the MCP server was started before the session and uses a different port, reconnect it with `/mcp`.
5. Close it when finished: `npm run session -- stop`.

## MCP tools

Playwright MCP: `browser_tabs` with action `list` shows the pages of the shared session.

## Expected outputs

- One running Chromium and `.session/active.json`, which points to it

## Error handling

- "Chromium for Playwright is not installed": run `npm run setup`.
- Connection refused from an MCP tool: no session is open. Do step 1.
- Inconsistent check: stop the session, start it again, and do not continue until it is consistent.

## Security considerations

- The session may be signed in. Anyone with access to this computer account can use its port, so close it after the work.
- `.session/` is ignored by Git. Keep it that way.
- `npm run agent` joins an open session, including its login. Close the session first when a clean start matters.

## Where files go

- `.session/`
