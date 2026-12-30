# Format of a check

Files in `security/checks/*.js`, plain JavaScript without `import`, `fetch` or files. Each check calls `check({...})`:

```js
check({
  id: 'SEC-001',
  title: 'Search does not return markup unencoded',
  owasp: 'A05 Injection',
  mode: 'active',
  expected: 'Markup in the search word is encoded',
  async run({ client, origin, evidence, finding }) {
    const marker = '<qa-probe-7f3>';
    const url = `${origin}/search?q=${encodeURIComponent(marker)}`;
    const r = await client.get(url);
    evidence(`HTTP ${r.status}, ${r.headers['content-type']}`);
    if (/html/.test(r.headers['content-type'] ?? '') && r.body.includes(marker)) {
      finding({
        title: 'The search word is returned without encoding', severity: 'High', confidence: 'confirmed', url,
        evidence: `The answer contains ${marker}`, impact: 'An attacker can run scripts in the browser of a visitor',
        fix: 'Encode the search word for HTML', steps: ['Open the address', 'Look for the marker in the source'], cwe: 'CWE-79',
      });
    }
  },
});

check({ id: 'SEC-002', title: 'Records of other users', owasp: 'A01 Broken Access Control', mode: 'active', expected: 'HTTP 403 or 404', blocked: 'Needs a second account' });
```

| Field | Meaning |
|---|---|
| `mode` | `passive`: only addresses of the inventory, no own headers. `active`: anything in the scope |
| `signedIn: true` | Gives `userClient` and `userPage`. Blocked without a sign-in |
| `blocked` | The reason, instead of `run` |

| Given to `run` | Use |
|---|---|
| `target`, `origin`, `inventory` | Address of the run, and `discovery/inventory.json` |
| `client.get(url, headers)` | `{ url, status, headers, cookies, body }`. Header names are in lower case. Redirects are not followed. `cookies` lists the flags without values |
| `client.send(method, url, { headers, form, data })` | `HEAD`, `OPTIONS`, or `POST` when test data is allowed |
| `await page()` | Guarded browser page: `goto`, `url`, `title`, `content`, `locator`, `getByRole`, `getByLabel`, `keyboard`, `onDialog(f)`, `cookies`, `storageKeys`, `waitForTimeout`, `blockedRequests` |
| `await certificate()` | `{ protocol, cipher, trusted, problem, validTo, issuer }`. Only for https websites |
| `evidence(text)` | What was seen. A pass without evidence counts as an error |
| `finding({...})` | Needs `title`, `severity`, `confidence`, `url`, `evidence`, `impact`, `fix` |
| `notApplicable(reason)` | The website has no such function |

A check may take 3 minutes. Evidence is cut after 2,000 characters. `console.log` helps while you write a check, and is not part of the report. If a check sends test data, run only the final version of the set, because each run sends it again.

One finding for each weakness: if it is on five pages, list the addresses in `url`, one per line.
