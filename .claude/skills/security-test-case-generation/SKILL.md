---
name: security-test-case-generation
description: Generate security test cases for the discovered website, based on OWASP references. Use after the security scope was approved.
---

# Security test case generation

## Purpose

Expand each check into concrete cases for this website. Checks: `src/security/security-checks.ts`.

## When to use it

After `security-scope` completed.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`
- `security/scope.json`
- `website-inventory.json`

## Steps

1. Generate: `npm run stage -- security-test-cases --run <site>/<run>`.
2. Read `test-cases/security-test-cases.md`. Cases without approval are blocked, and cases without a target are not applicable. Both stay visible.
3. Tell the tester about important areas that are blocked, for example IDOR checks that need a second account.

## MCP tools

None. The stage command does the work.

## Expected outputs

- `security-test-cases.json` and `.md`

## Error handling

- "Out of scope" on a case is correct behaviour. Change the scope only with the tester.

## Security considerations

- Do not add checks that brute-force, flood, exploit or delete.

## Where files go

- `artifacts/<site>/<run>/``test-cases/`

Reference: [coverage and OWASP mapping](coverage.md)
