---
name: security-scope-validation
description: Record permission and limits before any security test. Use before every security check, without exception.
---

# Security scope

Security tests run only against systems that the user may test. `scripts/scope.mjs` applies the recorded scope to every request, so a generated check cannot leave it by accident.

## Steps

1. Use the answers from the test-website skill. Otherwise ask whether the user owns the website or may test it, which environment it is, and which paths to leave out.
2. Record them:

   ```
   npm run qa -- scope --run <ref> --mode passive|active --authorized-by "<name>" [--exclude-path admin]
   ```

   Without permission: `npm run qa -- scope --run <ref> --mode none`.
3. Tell the user the recorded hosts, mode and excluded paths in one line.

## Rules

- `--authorized-by` needs a clear yes from the user in this conversation. Use their name if they gave it for this purpose, otherwise write `Confirmed by the user in the Claude Code chat`. A subagent never records permission.
- `--active-on-production` needs a second clear yes.
- Hosts are exact. Subdomains and API hosts are added with `--allow-host` only when the user named them and may test them.
- Write excluded paths without the first slash. Git Bash on Windows changes `/admin`.

## What the scope enforces

| Mode | Allowed |
|---|---|
| none | Nothing. The report shows security as not tested |
| passive | Ordinary GET requests to addresses in the inventory |
| active | Also GET requests with probe values and own headers. POST only if the run allows test data |

Always: at most 600 requests, 4 per second, no redirects followed, no PUT, PATCH or DELETE.
