# Website testing agents for Claude Code

Give Claude a website address. Its agents explore the site, design functional and security tests, write the Playwright scripts, run them and give you one report.

This repository contains the agents, their skills and a few small helper scripts. Test cases and test scripts are written for your website during each run.

## Getting started

See **[QUICKSTART.md](QUICKSTART.md)** for the full path from cloning the repository to a finished report, including the questions Claude asks during a run.

In short: `npm install`, start `claude`, connect the `playwright` server with `/mcp`, then type `/test-website` and answer the questions. The rest of this file explains what you get and how it works.

## If the website has a login

Copy `.env.example` to `.env` and enter a **test account of that website**. Never type a password in the chat. The account is used only after you say that it belongs to this website.

## Results

Everything for a run is in `runs/<site>/<run>/`:

| File | Content |
|---|---|
| **`report.html`** | The report: verdict, issues with evidence and fixes, functional and security results, coverage and limits. One file that you can send or print as PDF |
| `test-cases/test-cases.md` | All test cases as a readable Markdown document, grouped by function, with steps, expected results and status |
| `test-cases.xlsx` | The same test cases as a workbook, with results, smoke and regression suites, security checks and issues |
| `tests/` | The Playwright page objects and specs (Page Object Model) |
| `test-cases/`, `security/` | Test cases and security checks as data (JSON) |
| `results/`, `evidence/` | Screenshots, traces and raw results |
| `analysis/` | Failure analysis, exploratory sessions and the assessment |

Two copies are placed outside the run folder for convenience:

| Location | Content |
|---|---|
| `test-results/<site>-<run>-report.html` | A copy of the report, one flat file per run, so you find it without opening the run folder. This folder holds the report only |
| `scripts/<site>/<run>/` | The test codebase (page objects + specs) in Page Object Model structure, **only if you chose to save it**. `scripts/` is kept in the repository so you can commit it |

Git ignores `runs/` and `test-results/`, because they can contain private data of the tested website. Look at the screenshots before you share a report.

| Verdict | Meaning |
|---|---|
| Ready | Nothing speaks against a release in the parts that were tested |
| Ready with conditions | Usable, with known issues or gaps |
| Not ready | A serious issue is confirmed |
| Inconclusive | Too much could not be tested. The report says why |

## Agents and skills

| Agent | Skills | Task |
|---|---|---|
| Main conversation | `test-website`, `security-scope-validation` | Asks you, starts the agents, gives the result |
| `website-discovery-agent` | `website-discovery`, `browser-session-management` | Pages, functions, forms, APIs, sign-in |
| `functional-testing-agent` | `test-case-generation`, `user-test-cases`, `playwright-script-generation`, `exploratory-testing` | Designs, writes and runs the functional tests |
| `failure-analysis-agent` | `failure-analysis` | Finds out why tests failed |
| `security-testing-agent` | `security-testing`, `security-scope-validation` | OWASP Top 10 checks, and OWASP ZAP if you use it |
| `reporting-agent` | `report-generation` | Report and workbook |

## Security tests

Test only websites that you own or may test. The helper scripts limit every generated security check: only the approved host, at most 4 requests per second and 600 in total, no PUT, PATCH or DELETE. Test data is never sent on production.

OWASP ZAP is optional. Start it, and set `ZAP_API_URL` and `ZAP_API_KEY` in `.env`.

## Limits

- Tests run in Chromium. Load tests and source code reviews are not included.
- The agents design the tests, so two runs can differ in detail. Counting, verdict and security limits follow fixed rules.
- Automated security checks do not replace a penetration test.
- CAPTCHA and anti-bot protection are not bypassed. With a one-time code, you sign in yourself in a visible window.

## If something goes wrong

| Problem | Solution |
|---|---|
| Something is missing | `npm run qa -- doctor` names it |
| Claude has no browser tools | Type `/mcp` and connect the `playwright` server |
| "Port 9333 is used" | `npm run qa -- browser stop`, or close the program that uses it |
| Many tests are blocked | Permission, an account or test data was missing. The report names it |
