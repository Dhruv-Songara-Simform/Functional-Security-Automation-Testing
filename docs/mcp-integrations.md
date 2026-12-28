# MCP integrations

The project uses one MCP server: Playwright MCP. It runs locally and needs no API key.

## Playwright MCP

| | |
|---|---|
| Purpose | Lets Claude look at and operate the website during discovery, test design and failure analysis |
| Repository | https://github.com/microsoft/playwright-mcp |
| Installation | `npm install` (package `@playwright/mcp`, fixed version in `package.json`) |
| Configuration | `.mcp.json` in this project. Global Claude Code settings are not changed |
| Environment variables | None required. `AGENT_BROWSER_PORT` changes the port |
| Permissions | Full control of the shared browser, which may be signed in |

```json
{
  "mcpServers": {
    "playwright": {
      "type": "stdio",
      "command": "node",
      "args": ["${CLAUDE_PROJECT_DIR:-.}/scripts/playwright-mcp.mjs"]
    }
  }
}
```

`scripts/playwright-mcp.mjs` starts the official server with `--cdp-endpoint`, so it joins the agent's browser and never
opens another one. Without an open session, its tools report a connection error.

### Validation

1. `npm run mcp:validate` starts the server as configured, lists its tools and checks that it sees a page which the
   agent opened. This check passed when the framework was built.
2. In Claude Code, open `/mcp` and approve the `playwright` server.
3. `npm run session -- start`, then ask Claude to list the browser tabs.

### Known limitations

- If port 9333 is in use, the session takes another port. Start the session first, then reconnect the server in `/mcp`.
- Playwright MCP is not a security boundary. The rules in the Skills keep it on the target site.
- `npm run agent` does not use MCP. MCP is the connection between Claude and the browser; the engine and the generated
  tests use Playwright directly, in the same browser.

## OWASP ZAP

ZAP is connected through its official API with `src/security/zap-adapter.ts`, not through MCP. ZAP also has an official
MCP add-on, announced as an alpha release in April 2026. The API was chosen because it enforces the scope in code.
See the [security testing guide](security-testing-guide.md).

## Not used

| Server | Reason |
|---|---|
| Browserbase, GitHub, Context7, Postman, Atlassian | Need an account or API key, or work best with one |
| Chrome DevTools | Playwright MCP already provides console, network, snapshot and screenshot tools |
| Filesystem | Claude Code can already read and write project files |
