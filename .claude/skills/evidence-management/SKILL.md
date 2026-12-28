---
name: evidence-management
description: Find, check and handle screenshots, traces and logs of a run. Use when evidence has to be inspected, shared or cleaned up.
---

# Evidence management

## Purpose

Keep evidence complete, linked to its test and free of secrets. Module: `src/storage/evidence-manager.ts`.

## When to use it

When a result needs proof, or before evidence leaves this computer.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`

## Steps

1. List the files: `npm run stage -- status --run <site>/<run>` and the `generatedFiles` entry in `manifest.json`.
2. Match evidence to a test by its ID, for example `TC-012-attempt-1.png` in the report folder.
3. Before sharing, look at every screenshot and leave out traces of signed-in pages.
4. Delete old runs only when the tester names them.

## MCP tools

None.

## Expected outputs

- Evidence that is linked from the reports

## Error handling

- A missing screenshot means that the page could not be captured. The diagnostics are still in the results.

## Security considerations

- Password fields are masked in screenshots. Other private data is not.
- Logs and JSON files pass through `src/utils/secrets-manager.ts`. Trace files do not.

## Where files go

- `artifacts/<site>/<run>/``evidence/`, `discovery/screenshots/` and `logs/agent.log`
