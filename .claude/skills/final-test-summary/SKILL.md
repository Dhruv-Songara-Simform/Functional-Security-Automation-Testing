---
name: final-test-summary
description: Write and present the final summary of a run. Use as the last step of every run.
---

# Final test summary

## Purpose

Give the tester a short and honest result. Module: `src/reporting/report-generator.ts`.

## When to use it

When all other stages are finished, failed or blocked.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`

## Steps

1. Write it: `npm run stage -- summary --run <site>/<run>`.
2. Read `final-summary.md` and the stages in `manifest.json`.
3. Tell the tester: pages covered, tests passed, failed and blocked, the main failure groups, security findings by severity and confidence, and the report paths.
4. Name everything that did not run and what is needed to run it.

## MCP tools

None.

## Expected outputs

- `final-summary.md`

## Error handling

- If a stage failed or was blocked, do not call the run completed.

## Security considerations

- Do not repeat secrets or personal data from the evidence.

## Where files go

- `artifacts/<site>/<run>/``final-summary.md`
