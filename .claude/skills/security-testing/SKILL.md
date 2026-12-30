---
name: security-testing
description: Design security checks for a website from the OWASP Top 10 and the Web Security Testing Guide, run them inside the approved scope with OWASP ZAP, and review the findings. Use only after the scope was recorded.
---

# Security testing

You write the checks for this website. A fixed runner executes them inside the recorded scope.

## Steps

1. Read `security/scope.json`. If its mode is `none`, stop. Never record permission yourself.
2. Read [coverage.md](coverage.md) and `discovery/inventory.json`. For each row decide: check it, not applicable, or blocked. Every row gets an entry, so that gaps are visible.
3. Write the checks to `security/checks/*.js`, as [checks-api.md](checks-api.md) describes. Aim them at real addresses, parameters, cookies and APIs of this website.
4. Run them: `npm run qa -- security --run <ref>`. A check with the result `error` proves nothing. Correct it if the check is wrong, or leave the error if the website prevents an answer.
5. If the doctor shows ZAP as `ok`: `npm run qa -- zap --run <ref>`. Run it after step 4, not at the same time. ZAP does not repeat alerts of earlier runs. The output marks them: confirm them with a check of your own, or dismiss them as `false-positive` with the reason "no longer present".
6. Review every finding, first the severe ones. Repeat its steps inside the scope. Write what you learned to `security/reviews.json`:

   ```json
   [{ "id": "SEC-004", "title": "exact title of the finding", "decision": "false-positive", "reason": "The value is inside a JSON answer that browsers do not render" }]
   ```

   `id` is the check, or the ZAP rule such as `ZAP-10038`. `decision` is `confirmed`, `false-positive` or `duplicate` (ZAP reports what one of your checks already found). The reason names what you saw. If you are not sure, write nothing, and the finding stays suspected.

## Judging

- `confirmed` only if the evidence shows the weakness directly, for example unencoded markup in an HTML answer. A missing header is a fact, but usually `Low`.
- Severity follows the real effect on this website. A public page that can be framed is not `High`.
- `fix` tells a developer what to change, for this website's technology if you know it.

## Limits

- No denial of service, brute force, password guessing, or changes to other users' data.
- Prove a weakness with the smallest step, then stop. Do not read other people's data.
- Never quote secrets that you find. Name the place only.
- "Blocked by scope" is correct behaviour. Never work around it, for example with curl or the browser. Report the gap.
- Do not use Playwright MCP for probe values, because the scope does not cover it. Use it to look at pages.
