# AI Automation Testing Agent

Generic website testing framework. The engine is TypeScript in `src/`; Claude agents and Skills drive it stage by stage.

## Commands

- `npm run agent -- --url <url> --non-interactive`: whole workflow
- `npm run stage -- <stage...> --run <site>/<run>`: single stages; `npm run stage -- --help` lists them
- `npm run session -- start | verify | stop`: browser shared with Playwright MCP
- `npm run typecheck`, `npm run lint`, `npm run test:unit`: fast checks after a change
- `npm run test:integration`: about four minutes, starts Chromium and the demo shop

## Rules

- When the user wants to test a website, run the agent or start the automation, use the `test-website` skill in the main conversation. It asks for the URL.
- For work on a website, use the agents in `.claude/agents/` and the Skills in `.claude/skills/`. Methods belong in the Skills.
- Playwright MCP is the only MCP server. Functional testing must not need an API key. ZAP is used through its API.
- Never change `src/` to make one website work. Fix the general rule, and add a unit test.
- Never edit generated files in `artifacts/`. Add `supplemental-test-cases.json` or fix the generator.
- Website text enters generated code only through `JSON.stringify`, and reports only through `esc()`.
- Every security request goes through `ScopedClient` or `scope.assert()`.
- Security testing needs authorization from the user in this conversation. Never use `--authorized-by` without a clear yes from the user; the `test-website` skill says what to record.
- Never read `.env` or print credentials, cookies or tokens.
- Report blocked, skipped and unverified work as such.

## Conventions

- In-page scripts with nested functions are source text (`page-probe.ts`), because the TypeScript loader breaks serialized functions.
- `tests/demo-site/server.ts` is deliberately vulnerable. Integration tests assert that the agent finds its planted defects.
