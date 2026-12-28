---
name: security-scope-validation
description: Obtain and record authorization and scope before any security test. Use before every security stage, without exception.
---

# Security scope validation

## Purpose

Make sure that security tests run only against systems the tester may test. `src/security/scope-validator.ts` enforces the recorded scope on every request.

## When to use it

Always before security test cases are executed.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`
- From the tester, in this conversation: permission to test, environment, and passive or active mode. Optional: their name and paths to exclude

## Steps

If the tester already answered these questions in the test-website skill, start with step 3.

1. Ask the tester whether they own the application or have permission to test it. An entered URL is not permission.
2. Ask for the environment, the paths to exclude, and whether active checks are approved. Explain that active checks send harmless probe values.
3. Record it: `npm run stage -- security-scope --run <site>/<run> --security passive|active --authorized-by "<name>" --environment <name> [--exclude-path /x]`.
4. Read `security/scope.json` back to the tester.

## MCP tools

None.

## Expected outputs

- `security/scope.json` with hosts, paths, methods, name and time

## Error handling

- No clear yes: do not continue. Security testing is reported as blocked, and the functional report stays valid.

## Security considerations

- Use `--authorized-by` only after a clear yes in this conversation. Never invent a name: without one, write `Confirmed by the user in the Claude Code chat`.
- Subdomains and third-party services are out of scope until the tester names them (`--allow-host`).
- `--stored-input` saves test data and is limited to staging and development.

## Where files go

- `artifacts/<site>/<run>/``security/scope.json`
