# Security testing

Test only systems that you own or have written permission to test.

## Authorization

The agent asks for confirmation, your name, the environment, excluded paths and whether active checks are allowed. Without
a yes, security testing is blocked and the functional report is still written. For unattended runs:

```bash
npm run agent -- --url <url> --non-interactive --security passive --authorized-by "Your Name" --environment staging
```

Only the entered host is in scope. Add others with `--allow-host`, restrict with `--allow-path`, and exclude with
`--exclude-path`. The scope is checked in code before each request, and redirects are not followed.

## Modes

| Mode | What it does |
|---|---|
| `passive` | Normal requests; reads headers, cookies and content |
| `active` | Also sends harmless probe values, unusual input and a few well-known paths. Changes nothing |
| `--stored-input` | Also saves marked test data through forms. Staging and development only |

Limits: one request every 250 ms, at most 600 requests, no brute force, no denial of service, no destructive input.
All checks are listed in [coverage.md](../.claude/skills/security-test-case-generation/coverage.md).

## OWASP ZAP

ZAP adds its passive rules and a small active scan. It is optional, and its key is the only API key in the framework.

1. Install ZAP from https://www.zaproxy.org/download/. It needs Java 17 or later on Windows and Linux.
2. Start it, either as a desktop application or without a window:

   ```bash
   zap.bat -daemon -host 127.0.0.1 -port 8080 -config api.key=<your-key>
   ```

   On Linux and macOS the command is `zap.sh`.
3. In the desktop application, copy the key from Tools > Options > API.
4. Put the address and the key into `.env`:

   ```env
   ZAP_API_URL=http://127.0.0.1:8080
   ZAP_API_KEY=<your-key>
   ```

5. Check with `npm run doctor`.

The active scan uses three rules (40012 reflected XSS, 40018 SQL injection, 20019 external redirect) with low strength,
one thread and a delay. It scans only discovered addresses with parameters and ends after five minutes at most. ZAP is
not signed in, so it receives public pages only.

## Reading findings

- **Confirmed**: directly observed, for example a missing header.
- **Suspected**: an indicator. Verify it by hand. All ZAP alerts are reported as suspected.
- **Blocked** and **error** results are gaps in the test, not passes.

IDOR needs a second account and `AGENT_OWNED_RECORD_URLS`. Idle timeout and login rate limits need a manual test.
