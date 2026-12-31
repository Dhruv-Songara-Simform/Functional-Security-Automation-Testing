# Quick start

From cloning the repository to a finished report. Follow the steps in order.

## 1. Prerequisites

- [Node.js](https://nodejs.org) 24 or later
- Git
- [Claude Code](https://claude.com/claude-code)
- Optional: [OWASP ZAP](https://www.zaproxy.org/) if you want its scan in the security tests

## 2. Clone and install

```bash
git clone https://github.com/Dhruv-Songara-Simform/Functional-Security-Automation-Testing.git
cd Functional-Security-Automation-Testing
npm install
```

`npm install` also downloads the Chromium test browser. If that step is skipped on a restricted network, run it later with `npm run qa -- setup`.

## 3. (Optional) Set up a login

Only if the website you want to test has a sign-in:

1. Copy `.env.example` to `.env`.
2. Put a **test account of that website** in `AGENT_TEST_USERNAME` and `AGENT_TEST_PASSWORD`.

Never type a password in the chat. The account is used only after you confirm, during the run, that it belongs to the website being tested.

## 4. (Optional) Enable OWASP ZAP

Only if you want ZAP's scan in the security tests:

1. Start OWASP ZAP (it must be running before the security stage).
2. In `.env`, set `ZAP_API_URL` (for example `http://127.0.0.1:8080`) and `ZAP_API_KEY`.

Without this, the security stage still runs its own OWASP Top 10 checks; ZAP is simply recorded as not run.

## 5. Check the setup

```bash
npm run qa -- doctor
```

Node.js, Chromium and Playwright MCP must show `ok`. A missing test account or ZAP is fine — they are optional. Fix anything else with the command the doctor prints.

## 6. Open the project and start Claude

Run Claude inside the **chat terminal** (the Claude Code chat panel), not a plain terminal. In the chat you see the **agent map** and can follow each agent's progress — discovery, functional tests, failure analysis, security, report — as it happens.

**Recommended: open the folder in a new VS Code window.** This gives the clearest agent tracking.

1. Open **VS Code**.
2. **File → New Window**, then **File → Open Folder…** and choose the `Functional-Security-Automation-Testing` folder (the one you cloned).
3. Open the Claude Code chat panel in that window (the Claude icon in the sidebar, or the Claude Code command from the command palette). It starts in this project automatically.

**Alternative: from a terminal.** Navigate to the folder and start Claude there:

```bash
cd path/to/Functional-Security-Automation-Testing
claude
```

Either way, once Claude is running in the project, type `/mcp` and approve the `playwright` server (the agents drive the browser through it). Then start a run:

```
/test-website
```

## 7. Answer the questions

Claude asks a short set of questions, then works on its own:

1. **The website address.** The URL to test.
2. **Your own test cases**, if you have any — Excel, CSV, PDF, Markdown, text, JSON or Gherkin (save a Word file as PDF first). Without any, Claude designs the whole set.
3. **Security permission and environment.** Whether you own or may test the site, and whether it is development, staging or production. Without a clear yes, only functional tests run.
4. **The test account**, if one is configured — whether it is meant for this website.
5. **The test codebase.** Whether the Playwright page objects and specs should also be saved in `scripts/`, not only in the run folder.
6. **Test data**, on development or staging only — whether the tests may submit forms and complete orders with test data.

After this, Claude runs discovery, functional tests, failure analysis, security checks (if approved) and the report by itself. It may ask you to approve a command along the way.

## 8. Read the results

When the run finishes, Claude gives you the verdict and links. The full output is in `runs/<site>/<run>/`:

- **`report.html`** — the single report (verdict, issues with evidence and fixes, functional and security results, coverage and limits). Open it, or print it to PDF.
- `test-cases/test-cases.md` and `test-cases.xlsx` — all test cases with their results.
- `tests/` — the Playwright page objects and specs.

For convenience, a copy of the report is also at `test-results/<site>-<run>-report.html`, and — if you chose to save the codebase — the scripts are at `scripts/<site>/<run>/`.

See [README.md](README.md) for what each file contains, the verdicts, the agents and skills, the security limits and troubleshooting.

## If something goes wrong

| Problem | Solution |
|---|---|
| Something is missing | `npm run qa -- doctor` names it |
| Claude has no browser tools | Type `/mcp` and connect the `playwright` server |
| "Port 9333 is used" | `npm run qa -- browser stop`, or close the program that uses it |
| Many tests are blocked | Permission, an account or test data was missing — the report names it |
