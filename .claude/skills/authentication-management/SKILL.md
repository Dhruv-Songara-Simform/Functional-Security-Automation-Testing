---
name: authentication-management
description: Sign in to a website with an approved test account and keep the login for later stages. Use when a login form was detected or signed-in pages failed to load.
---

# Authentication management

## Purpose

Sign the shared browser session in and verify it. The logic is in `src/browser/authentication-manager.ts`; the stage is `authenticate`.

## When to use it

When discovery reports a login, when tests fail as `authentication-failure`, or when a session expired.

## Required inputs

- Run reference in the form `<site>/<run>`, for example `example-com/run-001`
- Test account in `AGENT_TEST_USERNAME` and `AGENT_TEST_PASSWORD` (in `.env`), or typed by the tester into `npm run agent`

## Steps

1. Check `discovery/authentication.json` for `detected` and `status`.
2. During a test-website run, do not wait for an account: report it as blocked and continue. Otherwise, if no account is configured, ask the tester to put one in `.env` or to run `npm run agent -- --resume <site>/<run>` in their own terminal, which hides the password. Do not ask for the password in the chat.
3. Sign in: `npm run stage -- authenticate explore-private inventory --run <site>/<run>`.
4. For MFA, CAPTCHA or single sign-on, ask the tester to run `npm run agent -- --resume <site>/<run> --headed`, complete the challenge in the window and type `done`.
5. Confirm that the status is `authenticated` and that private pages appear in the inventory.

## MCP tools

None. Do not type credentials with Playwright MCP: tool arguments end up in the transcript.

## Expected outputs

- `authentication.json` with status, login URL and landing page, but no credentials

## Error handling

- "Login did not succeed": stop after one failure with stored credentials, so that the account is not locked. Ask the tester to check the account.
- "No test account was provided": continue. Signed-in tests are reported as blocked.

## Security considerations

- Never write credentials, cookies or tokens to a file, a command line or the chat.
- Never read `.env`.
- Never bypass a login, MFA or CAPTCHA.

## Where files go

- `artifacts/<site>/<run>/``discovery/authentication.json`
