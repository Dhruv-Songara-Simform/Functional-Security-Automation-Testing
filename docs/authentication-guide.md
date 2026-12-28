# Authentication

## Provide a test account

- Interactive: the agent asks when it finds a login. The password is not shown.
- Unattended: set `AGENT_TEST_USERNAME` and `AGENT_TEST_PASSWORD` in `.env`.

Without an account, signed-in tests are reported as blocked, and everything else runs.

## What the agent does

1. Finds the login form and signs in. It also handles forms that ask for the password in a second step.
2. Accepts the login only when the form has disappeared, and looks for a logout control.
3. Explores again and classifies a page as private only when a signed-out visitor is refused.
4. Signs in again when the session was lost.

With an account from `.env` it tries once, with typed accounts twice. This protects the account from being locked.

## MFA, CAPTCHA and single sign-on

These need a person. Run in a terminal with a visible browser:

```bash
npm run agent -- --url <url> --headed
```

Complete the step in the window and type `done`. The agent never tries to bypass it. After a single sign-on, the test
for logging in stays blocked, because the agent does not know the account.

## Forms for registration and password reset

They are found, and their fields are validated, but they are never submitted.

## Protection of credentials

- They exist in memory and in the environment of the test process, and in `.env` if you put them there.
- Logs, JSON files and reports are redacted. A very simple password, meaning one lower- or upper-case word of up to ten
  letters, is not masked in website text. Use a stronger one.
- Tests that type credentials never record a trace. Traces of signed-in pages are off by default.
