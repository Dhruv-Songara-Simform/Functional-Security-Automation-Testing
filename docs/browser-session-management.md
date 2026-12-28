# Browser session

One local Chromium serves the whole run.

1. `local-chromium.ts` starts Chromium with an empty temporary profile and a debugging port on 127.0.0.1.
2. `playwright-connector.ts` connects over CDP. It is the only place that connects, and it never starts a browser.
3. Discovery, login, generated tests, security checks and Playwright MCP use the same default context, so they share
   cookies and storage.
4. The browser is closed and the profile deleted at the end of the run.

## Signed-out work

Tests of public pages and login tests must see the site signed out. They use an additional, empty context in the same
browser. The shared login is not touched.

## Sharing a session between commands

```bash
npm run session -- start      # add --headed to see the window
npm run session -- verify
npm run session -- stop
```

While it is open, all commands and Playwright MCP join it. `npm run agent` joins it too, with its cookies. Stop it first
if you want a clean start.

## Verification

At the start of every run, a second connection must see a cookie and a page that the first one created. If not, the run
stops. `tests/integration/session.test.ts` also proves sharing with a separate Playwright Test process, and that a
login survives a browser crash.

## Recovery

If the browser is lost, the agent starts a new one, restores cookies and local storage from memory and signs in again if
necessary.

## Security

The debugging port has no password. Any program that runs under your account can control the browser while it is open.
