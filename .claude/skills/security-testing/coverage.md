# What to cover

Categories: OWASP Top 10:2025. Methods: OWASP Web Security Testing Guide (WSTG).

| Area | Category | Mode | What to look for |
|---|---|---|---|
| Pages and APIs without sign-in | A01 Broken Access Control | passive, or active if the address is not in the inventory | Signed-in addresses and their APIs answer 401, 403 or the login, not data |
| IDs of other users | A01 Broken Access Control | active | Needs two accounts and records you may read. Otherwise blocked |
| Forged requests (CSRF) | A01 Broken Access Control | passive for tokens, active for an own `Origin` | Forms that change data have a token, or the session cookie is SameSite |
| Open redirect | A01 Broken Access Control | active | Parameters such as `url`, `next`, `return` in the inventory. Read the `location` header |
| Cross-origin access | A02 Security Misconfiguration | active | Own `Origin` header is not reflected together with credentials |
| Content Security Policy | A02 Security Misconfiguration | passive | Present, and scripts are really limited: no `unsafe-inline` without nonce, no `*` |
| Framing, nosniff, referrer | A02 Security Misconfiguration | passive | `frame-ancestors` or X-Frame-Options, `nosniff`, a referrer policy |
| Exposed files | A02 Security Misconfiguration | active | `/.git/HEAD`, `/.env`, `/swagger.json`, `/openapi.json`, `/actuator`. Compare with the answer for a random path |
| Directory listing | A02 Security Misconfiguration | active | Folders of known files |
| Sensitive information | A02 Security Misconfiguration | passive | Keys, internal addresses, e-mail lists, comments in HTML, scripts and API answers |
| Old libraries | A03 Software Supply Chain Failures | passive | Versions in script names and comments, compared with known problems |
| Third-party scripts | A03 Software Supply Chain Failures | passive | Scripts from other hosts without `integrity` |
| HTTPS and certificate | A04 Cryptographic Failures | passive | http leads to https, TLS 1.2 or later, valid certificate, HSTS of 180 days or more |
| Mixed content | A04 Cryptographic Failures | passive | No http files in https pages |
| Caching of private pages | A04 Cryptographic Failures | passive | `no-store` on signed-in pages |
| Reflected markup (XSS) | A05 Injection | active | A harmless marker such as `<qa-probe-7f3>` in each parameter, HTML answer and rendered page |
| Script in the page address (DOM XSS) | A05 Injection | active | The marker in the part after `#`. Check the rendered page |
| SQL injection | A05 Injection | active | One quote against two quotes: database errors or different results. No time delays |
| Stored markup | A05 Injection | active | Only if test data is allowed |
| Rate limiting | A06 Insecure Design | active | About 12 requests to a harmless API. Never the login. The runner sends at most 4 per second, so a missing limit is only `suspected` |
| Cookie flags | A07 Authentication Failures | passive | Session cookies: HttpOnly, Secure, SameSite, sensible lifetime |
| Tokens in the page | A07 Authentication Failures | passive | Tokens in localStorage or in addresses |
| Login form | A07 Authentication Failures | passive | Sent over https, never as GET |
| Error details | A10 Mishandling of Exceptional Conditions | active | Unknown path and odd parameter: no stack trace or version |

A08 and A09 cannot be judged from outside. The report shows them as not covered.
