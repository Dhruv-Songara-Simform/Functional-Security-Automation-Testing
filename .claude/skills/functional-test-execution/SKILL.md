---
name: functional-test-execution
description: Run the generated Playwright tests of a run in the shared browser session and record the results. Use after the generated code was validated.
---

# Functional test execution

## Purpose

Execute the specs with Playwright Test and record passed, failed, skipped and blocked tests with evidence. Module: `src/execution/functional-executor.ts`.

## When to use it

After `validate-code` completed, or to repeat a run after a fix.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`
- Test account in `.env` if signed-in tests should run

## Steps

1. Execute: `npm run stage -- execute-functional --run <site>/<run>`. Allow about one second per test.
2. Compare the counts with the number of test cases.
3. Continue with the failure-analysis skill, even when everything passed: it also reports tests that passed only on retry.

## MCP tools

None. The stage command does the work.

## Expected outputs

- `functional-results.json`; for every failed attempt a screenshot, browser diagnostics and, for signed-out pages, a trace

## Error handling

- Blocked tests are not failures and not passes. Report them separately with their reason.
- If Playwright produced no results, the stage fails with its output. Fix that before you interpret anything.

## Security considerations

- Traces of signed-in pages contain session cookies. They are off unless `AGENT_TRACE_AUTHENTICATED=true`.
- Never change an assertion to make a test pass.

## Where files go

- `artifacts/<site>/<run>/``test-results/` and `evidence/functional/`
