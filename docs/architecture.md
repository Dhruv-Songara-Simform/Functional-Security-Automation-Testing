# Architecture

```text
 npm run agent / npm run stage          Claude Code agents + Skills
              \                              /          \
               v                            v            v
        Orchestrator -> WorkflowManager (16 stages)   Playwright MCP
              |                                          |
   discovery / generation / execution / security         |
              |                                          |
              +------> BrowserSessionManager <-----------+
                               |  CDP, loopback only
                       one local Chromium
```

## Layers

| Folder | Responsibility |
|---|---|
| `src/cli` | Commands, options, questions to the tester |
| `src/agent` | Stage order, reuse, blocking, manifest |
| `src/browser` | Browser process, connection, login, session check |
| `src/discovery` | Crawl queue, page analysis, verified locators, inventory |
| `src/generation` | Site model, test cases, test data, page objects, specs |
| `src/execution` | Playwright Test process, result reporter, security executor |
| `src/security` | Scope, checks, ZAP adapter, finding classification |
| `src/analysis` | Failure classification from errors, console and network |
| `src/reporting` | HTML reports and summary |
| `src/storage` | Run folders, artifacts, evidence |
| `src/utils` | URLs, secrets, logging, errors |
| `config` | Environment validation and limits |
| `tests/functional` | Base classes, fixtures and assertions that generated tests import |
| `tests/unit`, `tests/integration`, `tests/demo-site` | Tests of the framework itself |

## Decisions

**Test cases are data.** A case contains declarative actions such as `{ "op": "click", "element": "nav.aboutLink" }`.
Only `test-spec-generator.ts` turns actions into code, so website text, people and Claude cannot inject code.

**Locators are verified during discovery.** For each element, candidates are tried in this order: test id, role with
name, label, placeholder, id, name, text. The first one that matches exactly that one element is kept.

**Every stage writes JSON and reads JSON.** This makes stages repeatable and runs resumable.

**Failures are contained.** A failed stage blocks only the stages that need its output.

## Differences from the original specification

- Browserbase and the GitHub, Context7, Filesystem, Chrome DevTools, Postman and Atlassian MCP servers are not used,
  so that functional testing needs no API key.
- `execution-manager.ts` was not created, because `WorkflowManager` already does its work.
- `tests/security` was not created. Security checks are generic engine code in `src/security`, and their tests are in
  `tests/unit` and `tests/integration`.
- Added: `src/generation/page-model.ts`, `src/discovery/page-probe.ts`, `src/discovery/locator-builder.ts`,
  `src/execution/result-reporter.ts`, `src/browser/local-chromium.ts` and the stage and session commands.
