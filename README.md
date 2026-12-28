# AI Automation Testing Agent

Enter a website URL. The agent explores the site, writes test cases, generates Playwright page objects and
specs, runs them, analyzes the failures, performs authorized security checks and writes HTML reports.

- Functional testing uses Playwright and Playwright MCP with a local Chromium. **It needs no API key.**
- Security testing uses built-in checks and, if you configure it, OWASP ZAP. **The ZAP key is the only API key.**

## Quick start

Requires [Node.js](https://nodejs.org) 24 or later, Git and [Claude Code](https://claude.com/claude-code) (terminal or
VS Code extension).

```bash
git clone <repository-url>
cd <repository-folder>
npm install
npm run setup     # downloads the matching Chromium
```

1. Open the folder in Claude Code, trust it, and approve the `playwright` MCP server when asked (or in `/mcp`).
2. Type this in the chat:

   ```text
   /test-website
   ```

3. Send the URL, and say whether security tests are allowed.

Claude's agents then explore the site, write and run the tests, analyze failures, run the allowed security checks and
give you links to the reports. "Run the agent" or "Test https://example.com" works too. Claude Code may ask you to
approve commands and browser actions while it works.

Only test websites that you own or have permission to test.

### Without Claude

`npm run agent` in a terminal asks for the URL and runs the same stages by fixed rules, without AI judgement. It asks
further questions only for a login, MFA or a CAPTCHA, and your authorization for security testing.

### Optional settings

Copy `.env.example` to `.env` to store a test account, limits or the ZAP connection:

```bash
cp .env.example .env      # Windows Command Prompt: copy .env.example .env
```

To add OWASP ZAP to the security tests, start ZAP and set `ZAP_API_URL` (usually `http://127.0.0.1:8080`) and
`ZAP_API_KEY` (in ZAP: Tools > Options > API) in `.env`. Without ZAP, the built-in security checks still run.

**Never put real keys or passwords in `.env.example`: it is published with the repository. Git ignores `.env`.**

## Results

| What | Where |
|---|---|
| Functional report | `reports/functional/<site>/<run>/index.html` |
| Security report | `results/security/<site>/<run>/index.html` |
| Summary | `artifacts/<site>/<run>/final-summary.md` |
| Inventory, test cases, scripts, evidence | `artifacts/<site>/<run>/` |

Every run has its own folders, so nothing is overwritten.

## Commands

| Command | Purpose |
|---|---|
| `npm run agent -- --url <url>` | Run without the URL question |
| `npm run agent -- --resume <site>/<run>` | Continue an interrupted run |
| `npm run agent -- --help` | All options |
| `npm run stage -- <stage> --run <site>/<run>` | Run single stages |
| `npm run session -- start`, `verify`, `stop` | Keep one browser open for stages and Playwright MCP |
| `npm run mcp:validate` | Prove that Playwright MCP works in the agent's browser |
| `npm run demo:site` | Start the local practice shop with planted defects |
| `npm run check` | Types, lint, unit and integration tests |

## Improving the agents

The agents in `.claude/agents/` say who does what, and the Skills in `.claude/skills/` say how. Edit a
[Skill](docs/skills-documentation.md) to change how a task is done. Start with `test-website` for the whole flow.

## Documentation

[Installation](docs/installation-guide.md) ·
[Configuration](docs/configuration-guide.md) ·
[Architecture](docs/architecture.md) ·
[Workflow](docs/agent-workflow.md) ·
[Skills and agents](docs/skills-documentation.md) ·
[MCP](docs/mcp-integrations.md) ·
[Browser session](docs/browser-session-management.md) ·
[Authentication](docs/authentication-guide.md) ·
[Functional testing](docs/functional-testing-guide.md) ·
[Security testing](docs/security-testing-guide.md) ·
[Reports](docs/reporting-guide.md) ·
[Troubleshooting](docs/troubleshooting.md) ·
[Limitations](docs/limitations.md)
