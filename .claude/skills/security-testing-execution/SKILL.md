---
name: security-testing-execution
description: Run the approved security checks, including OWASP ZAP when it is configured, and collect safe evidence. Use only after scope and security test cases exist.
---

# Security testing execution

## Purpose

Execute approved checks slowly and without damage. Modules: `src/execution/security-executor.ts` and `src/security/zap-adapter.ts`.

## When to use it

After the scope was approved and security test cases were generated.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`
- Optional: running OWASP ZAP with `ZAP_API_URL` and `ZAP_API_KEY` in `.env`

## Steps

1. Execute: `npm run stage -- security-execute security-report --run <site>/<run>`.
2. Read `security/results.json`. Review every finding with confidence `suspected`.
3. Repeat the reproduction steps of suspected findings by hand, inside the scope, and tell the tester the result.
4. Report blocked and error results as gaps, not as passes.

## MCP tools

Playwright MCP may be used to look at a suspected finding: `browser_navigate`, `browser_snapshot`. ZAP is controlled through its official API, not through MCP.

## Expected outputs

- `security/results.json`, updated security test cases and the HTML report

## Error handling

- ZAP not reachable: the ZAP cases become errors and the built-in checks still count. Check that ZAP is running and that the key matches.
- Result `error`: the check did not reach a conclusion. Never count it as passed.

## Security considerations

- Stay in scope. Do not exploit a finding further than its evidence needs.
- No denial of service, brute force, credential stuffing or data changes.
- Do not quote secrets that you find. Name the location only.

## Where files go

- `artifacts/<site>/<run>/``security/`
- `results/security/<site>/<run>/index.html`
