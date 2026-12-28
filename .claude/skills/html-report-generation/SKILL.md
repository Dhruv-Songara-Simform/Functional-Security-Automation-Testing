---
name: html-report-generation
description: Write the functional and security HTML reports of a run. Use after results exist or changed.
---

# Html report generation

## Purpose

Create self-contained reports that open without a network connection. Modules: `src/reporting/`.

## When to use it

After failure analysis or security execution.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`
- Results of the related stages

## Steps

1. Functional: `npm run stage -- functional-report --run <site>/<run>`.
2. Security: `npm run stage -- security-report --run <site>/<run>`.
3. Open the file and compare the totals with the JSON results.

## MCP tools

None. The stage command does the work.

## Expected outputs

- `reports/functional/<site>/<run>/index.html`
- `results/security/<site>/<run>/index.html`

## Error handling

- "Missing artifact": run the stage that the message names.

## Security considerations

- Reports are redacted, but screenshots can show private data. Look at them before you share a report.
- Do not publish a report without being asked.

## Where files go

- `reports/functional/` and `results/security/`
