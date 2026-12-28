# Security coverage

Categories follow the OWASP Top 10:2025. Methods follow the OWASP Web Security Testing Guide.

| Area | Check id | Mode |
|---|---|---|
| HTTPS enforcement | `https-enforcement` | passive |
| TLS configuration | `tls-configuration` | passive |
| Security headers | `header-csp`, `header-hsts`, `header-nosniff`, `header-framing`, `header-referrer` | passive |
| Cookie flags | `cookie-flags` | passive |
| Session handling | `session-id-in-url`, `session-rotation` | passive, active |
| Session expiration | `session-expiration` | passive |
| Logout invalidation | `logout-invalidation` | active |
| Authentication controls | `login-transport` | passive |
| Authorization | `anonymous-access` | passive |
| IDOR indicators | `idor` | active, needs two accounts |
| Input validation | `input-handling` | active |
| Reflected XSS indicators | `reflected-input` | active |
| Stored XSS indicators | `stored-input` | stored-input |
| SQL injection indicators | `sql-injection` | active |
| CSRF protection | `csrf-protection` | passive |
| Sensitive information | `sensitive-information`, `exposed-files` | passive, active |
| Directory listing | `directory-listing` | active |
| Error leakage | `error-leakage` | passive |
| CORS | `cors` | active |
| Open redirects | `open-redirect` | active |
| Rate limiting | `rate-limiting` | active |
| API exposure | `api-exposure` | passive |
| Mixed content | `mixed-content` | passive |
| Caching of private pages | `private-page-caching` | passive |
| OWASP ZAP | `zap-passive`, `zap-active` | passive, active |
