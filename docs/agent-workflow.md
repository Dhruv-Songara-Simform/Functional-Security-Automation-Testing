# Workflow

## Started from the Claude chat

`/test-website` asks for the URL and for permission to run security tests. Then the agents work one after another:

| Agent | Stages |
|---|---|
| `website-discovery-agent` | `explore-public` to `inventory` |
| `functional-testing-agent` | `generate-test-cases` to `execute-functional` |
| `failure-analysis-agent` | `analyze-failures`, `functional-report` |
| main conversation | `security-scope` |
| `security-testing-agent` | `security-test-cases` to `security-report` |
| `reporting-agent` | reports checked, `summary` |

## Stages

`npm run agent` runs the same stages in this order, without Claude:

| Step shown | Stage | Needs | Writes |
|---|---|---|---|
| 1-2 | `initialize` | | `discovery/target.json` |
| 3 | `explore-public` | initialize | `discovery/public-pages.json` |
| 4 | `authenticate` | explore-public | `discovery/authentication.json` |
| 4 | `explore-private` | authenticate | `discovery/private-pages.json` |
| 4 | `inventory` | explore-public | `website-inventory.json`, `.md`, `site-map.html` |
| 5 | `generate-test-cases` | inventory | `functional-test-cases.json`, `.md`, `page-elements.json` |
| 6 | `generate-code` | generate-test-cases | `tests/` |
| 6 | `validate-code` | generate-code | |
| 7 | `execute-functional` | initialize, validate-code | `functional-results.json`, `evidence/` |
| 8 | `analyze-failures` | execute-functional | `failure-analysis.json`, `.md` |
| 8 | `functional-report` | analyze-failures | `reports/functional/...` |
| 9 | `security-scope` | inventory | `security/scope.json` |
| 9 | `security-test-cases` | security-scope | `security-test-cases.json`, `.md` |
| 9 | `security-execute` | initialize, security-test-cases | `security/results.json` |
| 10 | `security-report` | security-execute | `results/security/...` |
| 10 | `summary` | | `final-summary.md` |

## Stage status

- **completed**: the stage did its work. Failing website tests do not make the stage fail.
- **failed**: an error stopped it.
- **blocked**: input is missing, such as an account or an authorization, or a needed stage did not complete.

The run is `completed` only when all stages are completed. Otherwise it is `completed-with-blocked-stages` or `failed`.
The command returns exit code 1 only for `failed`.

## Resume

`npm run agent -- --resume <site>/<run>` reuses completed stages. It repeats failed and blocked ones, and every stage
that depends on a repeated one. The agent signs in again when needed, because logins are never stored.

## Manifest

`manifest.json` contains the URL, run ID, times, current stage, status of each stage, generated files, counts and final
status. It is saved after every change.
