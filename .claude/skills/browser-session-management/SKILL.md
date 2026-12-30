---
name: browser-session-management
description: Open, use, sign in and close the browser that Playwright MCP and the test run share. Use before any Playwright MCP tool, when a website has a login, or when the browser connection fails.
---

# Browser session

One local Chromium is shared by Playwright MCP and the sign-in command. The generated tests start their own clean browsers and receive only the saved sign-in.

| Task | Command |
|---|---|
| Open | `npm run qa -- browser start` (add `--headed` to see it) |
| Sign in | `npm run qa -- login --run <ref> --url <address of the login page>` |
| Keep a sign-in done by a person | `npm run qa -- save-login --run <ref>` |
| Close, and delete saved sign-ins | `npm run qa -- browser stop` |

## Work with Playwright MCP

1. Prefer `browser_snapshot` to a screenshot, because it shows roles and names, which you need for locators.
2. Use element references only from the latest snapshot. Take a new one after every change.
3. When something misbehaves, read `browser_console_messages` and `browser_network_requests`.
4. Screenshots for the report go to `evidence/` in the run folder.

## Sign in

1. The run must allow the account: `useAccount` in `run.json` is true.
2. If the login is in a dialog or menu, find the address that shows the form directly.
3. Run `login` once. It types the account of `.env` into the form, so the password never reaches the chat.
4. Confirm it with something only a signed-in user sees, then continue.
5. If it fails, stop and report the message. Do not repeat it, because the account could be locked.

If a session expires during the run, `login` may be used again, because it worked before.

**A guest basket can live only in memory.** Some sites keep a signed-out basket in a page's memory, not in storage. Reaching the basket by a fresh `goto` then shows it empty, because that is a new page. Open it the way a visitor does, by clicking the basket control, so the same page keeps the items.

**State in sessionStorage.** A saved login keeps cookies and localStorage, not sessionStorage. If the site keeps something there (for example a basket id), later pages can misbehave. `login` saves it beside the sign-in and says so. Restore it in the page object before the first `goto`, from data that is already in localStorage, without reading the saved file in a spec:

```ts
await page.addInitScript(() => {
  const token = localStorage.getItem('token');
  if (token) { const b = JSON.parse(atob(token.split('.')[1])).bid; if (b) sessionStorage.setItem('bid', String(b)); }
});
```

## Limits

- Never type a password with a Playwright MCP tool: its arguments are recorded in the chat.
- Never read `.env` or `.session/`. Never print cookies or tokens.
- Never bypass a CAPTCHA, a one-time code or a login.
- "Port 9333 is used": another program or an old session uses it. Tell the user. Do not stop programs you did not start.
