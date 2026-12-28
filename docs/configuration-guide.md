# Configuration

All values are optional. Set them in `.env`.

| Variable | Default | Meaning |
|---|---|---|
| `ZAP_API_URL`, `ZAP_API_KEY` | empty | OWASP ZAP |
| `AGENT_TEST_USERNAME`, `AGENT_TEST_PASSWORD` | empty | Test account |
| `AGENT_SECOND_USERNAME`, `AGENT_SECOND_PASSWORD` | empty | Second account for the IDOR check |
| `AGENT_OWNED_RECORD_URLS` | empty | Records of the first account, separated by commas |
| `AGENT_MAX_PAGES` | 40 | Pages to explore |
| `AGENT_MAX_DEPTH` | 4 | Clicks from the start page |
| `AGENT_HEADED` | false | Show the browser |
| `AGENT_BROWSER_PORT` | 9333 | Port shared with Playwright MCP |
| `AGENT_TRACE_AUTHENTICATED` | false | Record traces of signed-in pages (they contain cookies) |

Wrong values stop the agent with a message that names the variable.

## Limits in code

| File | Content |
|---|---|
| `config/agent.config.ts` | Crawl and generation limits, for example three pages per URL pattern |
| `config/playwright.config.ts` | Timeouts and retries of generated tests |
| `config/security.config.ts` | Request rate, request limit, ZAP rules |

These apply to all websites. Command options are listed by `npm run agent -- --help`.

## Claude Code

`.claude/settings.json` allows the stage and session commands without a question. It asks before a command with
`--security`, and it denies reading `.env`. Personal changes belong in `.claude/settings.local.json`.
