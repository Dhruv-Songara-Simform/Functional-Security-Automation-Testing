import { createHash, randomBytes } from 'node:crypto';
import tls from 'node:tls';
import type { BrowserContext, Cookie, Page } from 'playwright';
import { securityConfig as cfg } from '../../config/security.config';
import { findLogout, requiresLogin, submitLogin } from '../browser/authentication-manager';
import type { BrowserSessionManager } from '../browser/browser-session-manager';
import { toLocator } from '../discovery/locator-builder';
import { settle } from '../discovery/website-explorer';
import { validValue } from '../generation/test-data-generator';
import type { FormInfo, Inventory, SecurityFinding, SecurityTestCase, Severity } from '../types';
import type { Credentials } from '../utils/secrets-manager';
import { redact } from '../utils/secrets-manager';
import { isLoopback, isUnsafeLink, urlTemplate } from '../utils/url-validator';
import type { ScopedClient, ScopedResponse, ScopeValidator } from './scope-validator';

export interface CheckContext {
  inventory: Inventory;
  scope: ScopeValidator;
  /** Uses the shared session's cookies. */
  client: ScopedClient;
  /** Sends no session cookies. */
  anonymous: ScopedClient;
  session: BrowserSessionManager;
  credentials?: Credentials;
  secondCredentials?: Credentials;
  ownedRecordUrls: string[];
}

export type FindingDraft = Pick<SecurityFinding, 'title' | 'severity' | 'confidence' | 'remediation'> & Partial<Pick<SecurityFinding, 'cwe' | 'urls' | 'reproduction'>>;

export interface Outcome {
  status: 'passed' | 'failed' | 'blocked' | 'not-applicable';
  detail: string;
  evidence?: string[];
  finding?: FindingDraft;
}

type Target = { url: string; title?: string; params?: Record<string, string>; testData?: string };

export interface CheckDefinition {
  id: string;
  category: string;
  owasp: string;
  title: string;
  mode: SecurityTestCase['mode'];
  severity: Severity;
  risk: string;
  expected: string;
  preconditions?: string[];
  steps: string[];
  /** Concrete targets for this website, or the reason why the check does not apply to it. */
  plan(inv: Inventory): Target[] | string;
  run(c: SecurityTestCase, ctx: CheckContext): Promise<Outcome>;
}

const pass = (detail: string, evidence: string[] = []): Outcome => ({ status: 'passed', detail, evidence });
const fail = (detail: string, evidence: string[], finding: FindingDraft): Outcome => ({ status: 'failed', detail, evidence, finding });
const blocked = (detail: string): Outcome => ({ status: 'blocked', detail });
const notApplicable = (detail: string): Outcome => ({ status: 'not-applicable', detail });

const A = {
  access: 'A01:2025 Broken Access Control',
  config: 'A02:2025 Security Misconfiguration',
  crypto: 'A04:2025 Cryptographic Failures',
  injection: 'A05:2025 Injection',
  design: 'A06:2025 Insecure Design',
  auth: 'A07:2025 Authentication Failures',
  exceptional: 'A10:2025 Mishandling of Exceptional Conditions',
};

const DB_ERRORS =
  /(SQL syntax.*MySQL|mysql_fetch|valid MySQL result|PostgreSQL.*ERROR|pg_query\(|unterminated quoted string|SQLite(3)?(::|\.)?\w*(Error|Exception)|SQLITE_ERROR|near ".*": syntax error|ORA-\d{5}|Unclosed quotation mark|Microsoft OLE DB|ODBC SQL Server|SQLSTATE\[)/i;
const STACK_TRACE =
  /(Traceback \(most recent call last\)|\bat [\w.$<>]+ ?\(.*:\d+:\d+\)|\bat [\w.$]+\([\w]+\.java:\d+\)|Stack trace:|System\.\w+Exception|Fatal error: .* on line \d+|Whitelabel Error Page|Werkzeug Debugger|DEBUG = True)/;
const SECRETS: [string, RegExp][] = [
  ['private key', /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['Stripe secret key', /\bsk_live_[A-Za-z0-9]{16,}\b/],
  ['database connection string', /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]+@/i],
];
const REDIRECT_PARAM = /^(url|next|redirect|redirect_?(to|uri|url)|return|return_?(to|url)|continue|dest|destination|goto|target|rurl|callback)$/i;

const isSessionCookie = (c: Cookie) => /sess|sid|auth|token|jwt|identity|login/i.test(c.name);
const digest = (v: string) => createHash('sha256').update(v).digest('hex');
const samplePages = (inv: Inventory) => inv.pages.slice(0, cfg.maxHeaderPages).map((p) => p.url);
const html = (r: ScopedResponse) => /html/i.test(r.headers['content-type'] ?? 'text/html');

/** Request parameters seen in links, page addresses and GET forms, one per URL template and name. */
export function parameterTargets(inv: Inventory): { url: string; param: string }[] {
  const out = new Map<string, { url: string; param: string }>();
  const add = (url: string, param: string) => {
    const u = new URL(url);
    if (u.origin !== inv.origin || isUnsafeLink(url)) return;
    const key = `${urlTemplate(url).split('?')[0]}|${param}`;
    if (!out.has(key)) out.set(key, { url, param });
  };
  for (const p of inv.pages) {
    for (const link of [p.url, ...p.links]) for (const name of new URL(link).searchParams.keys()) add(link, name);
    for (const f of p.forms) {
      if (f.method !== 'get' || f.kind === 'login') continue;
      for (const field of f.fields) {
        if (!field.param || ['checkbox', 'radio', 'file', 'password'].includes(field.type)) continue;
        const u = new URL(f.action);
        u.searchParams.set(field.param, 'test');
        add(u.toString(), field.param);
      }
    }
  }
  return [...out.values()].slice(0, cfg.maxInjectionTargets);
}

const withParam = (url: string, param: string, value: string) => {
  const u = new URL(url);
  u.searchParams.set(param, value);
  return u.toString();
};
const paramPlan = (inv: Inventory, testData: string): Target[] | string => {
  const targets = parameterTargets(inv);
  return targets.length ? targets.map(({ url, param }) => ({ url, params: { param }, testData: `${param} = ${testData}`, title: ` (parameter "${param}")` })) : 'No request parameter was discovered';
};

async function withPage<T>(ctx: CheckContext, fn: (page: Page, context: BrowserContext) => Promise<T>): Promise<T> {
  const context = await ctx.session.newAnonymousContext();
  try {
    return await fn(await context.newPage(), context);
  } finally {
    await context.close();
  }
}

async function signIn(page: Page, ctx: CheckContext, credentials: Credentials): Promise<string | undefined> {
  ctx.scope.assert(ctx.inventory.auth.loginUrl!);
  await page.goto(ctx.inventory.auth.loginUrl!, { waitUntil: 'domcontentloaded' });
  const outcome = await submitLogin(page, credentials);
  return outcome.status === 'success' ? undefined : `Sign-in did not succeed: ${outcome.evidence}`;
}

const privatePages = (inv: Inventory) => inv.pages.filter((p) => p.access === 'private');
const NEEDS_LOGIN = 'No signed-in area was explored';

function headerCheck(o: { id: string; header: string; severity: Severity; risk: string; fix: string; ok: (r: ScopedResponse) => boolean; httpsOnly?: boolean; owasp?: string }): CheckDefinition {
  return {
    id: o.id, category: 'HTTP security headers', owasp: o.owasp ?? A.config, title: `${o.header} header`, mode: 'passive', severity: o.severity, risk: o.risk,
    expected: `Every page sends an effective ${o.header} header`,
    steps: ['Request a sample of the discovered pages', `Read the ${o.header} response header`],
    plan: (inv) => (o.httpsOnly && !inv.origin.startsWith('https:') ? 'Only meaningful over HTTPS' : [{ url: inv.baseUrl, params: { urls: JSON.stringify(samplePages(inv)) } }]),
    async run(c, ctx) {
      const missing: string[] = [];
      let read = 0;
      for (const url of JSON.parse(c.params.urls) as string[]) {
        if (!ctx.scope.check(url).allowed) continue;
        const r = await ctx.client.cached(url);
        if (r.status >= 300 || !html(r)) continue;
        read++;
        if (!o.ok(r)) missing.push(url);
      }
      if (!read) return blocked('No sampled page could be read');
      return missing.length
        ? fail(`Missing or ineffective on ${missing.length} of ${read} sampled pages`, missing.map((u) => `${u}: no effective ${o.header}`), {
            title: `${o.header} header is missing or ineffective`, severity: o.severity, confidence: 'confirmed', cwe: 'CWE-693', remediation: o.fix, urls: missing, reproduction: [`Run: curl -sI ${missing[0]}`, `Check for ${o.header}`],
          })
        : pass(`Present on all ${read} sampled pages`);
    },
  };
}

export const CHECKS: CheckDefinition[] = [
  {
    id: 'https-enforcement', category: 'HTTPS enforcement', owasp: A.crypto, title: 'Plain HTTP is not usable', mode: 'passive', severity: 'High',
    risk: 'Traffic sent over HTTP can be read and changed by anyone on the network path', expected: 'HTTP requests are redirected to HTTPS or refused',
    steps: ['Request the site over http://', 'Check for a redirect to https://'],
    plan: (inv) => {
      const u = new URL(inv.baseUrl);
      if (isLoopback(u.hostname)) return 'The target runs on this computer (loopback), so no traffic crosses a network';
      if (u.protocol === 'https:' && u.port) return 'The site uses a custom HTTPS port, so its HTTP address is unknown';
      return [{ url: `http://${u.host}/` }];
    },
    async run(c, ctx) {
      const finding: FindingDraft = { title: 'The site can be used over unencrypted HTTP', severity: 'High', confidence: 'confirmed', cwe: 'CWE-319', remediation: 'Redirect every HTTP request to HTTPS with status 301 and enable HSTS.', reproduction: [`Run: curl -sI ${c.url}`] };
      let r: ScopedResponse;
      try {
        r = await ctx.anonymous.get(c.url);
      } catch (e) {
        if (/ECONNREFUSED|ETIMEDOUT|ECONNRESET|Timeout/i.test(String(e))) return pass('The site does not answer over HTTP');
        throw e;
      }
      const location = r.headers.location ?? '';
      if (r.status >= 300 && r.status < 400 && location.startsWith('https://')) return pass(`HTTP ${r.status} redirects to HTTPS`);
      return fail(`HTTP ${r.status} without a redirect to HTTPS`, [`GET ${c.url} -> ${r.status}${location ? `, Location: ${location}` : ''}`], finding);
    },
  },
  {
    id: 'tls-configuration', category: 'TLS configuration', owasp: A.crypto, title: 'TLS version and certificate', mode: 'passive', severity: 'High',
    risk: 'Old protocol versions or an invalid certificate allow interception', expected: 'TLS 1.2 or later with a trusted certificate that is not about to expire',
    steps: ['Open a TLS connection', 'Read the negotiated version and certificate', 'Offer only TLS 1.0/1.1 and expect a refusal'],
    plan: (inv) => (inv.origin.startsWith('https:') ? [{ url: inv.baseUrl }] : 'The site is not served over HTTPS'),
    async run(c, ctx) {
      ctx.scope.assert(c.url);
      const u = new URL(c.url);
      const port = Number(u.port || 443);
      const main = await tlsProbe(u.hostname, port);
      if ('error' in main) return blocked(`TLS connection failed: ${main.error}`);
      const days = Math.floor((Date.parse(main.validTo) - Date.now()) / 86_400_000);
      const evidence = [`Negotiated ${main.protocol}`, `Certificate valid until ${main.validTo} (${days} days)`, `Trusted by this computer: ${main.authorized ? 'yes' : `no (${main.authError})`}`];
      if (!main.authorized) return fail('The certificate is not trusted', evidence, { title: 'TLS certificate is not trusted', severity: 'High', confidence: 'suspected', cwe: 'CWE-295', remediation: 'Install a certificate for this host from a public authority, including the intermediate certificates. Rule out a TLS-inspecting proxy on the testing network first.' });
      const legacy = await tlsProbe(u.hostname, port, { minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0' });
      if (!('error' in legacy)) return fail(`${legacy.protocol} is accepted`, [...evidence, `Server accepted ${legacy.protocol}`], { title: 'Deprecated TLS versions are accepted', severity: 'Medium', confidence: 'confirmed', cwe: 'CWE-326', remediation: 'Disable TLS 1.0 and 1.1 on the server or load balancer.' });
      if (days < 14) return fail(`The certificate expires in ${days} days`, evidence, { title: 'TLS certificate is about to expire', severity: 'Low', confidence: 'confirmed', cwe: 'CWE-298', remediation: 'Renew the certificate and automate renewal.' });
      return pass(`${main.protocol}, trusted certificate`, [...evidence, 'TLS 1.0/1.1 handshake did not complete']);
    },
  },
  headerCheck({ id: 'header-csp', header: 'Content-Security-Policy', severity: 'Medium', risk: 'Injected scripts run without a second line of defence', fix: "Send a Content-Security-Policy that restricts script sources and avoids 'unsafe-inline' for scripts.", ok: (r) => /(default|script)-src/.test(r.headers['content-security-policy'] ?? '') }),
  headerCheck({ id: 'header-hsts', header: 'Strict-Transport-Security', severity: 'Medium', risk: 'A first visit can be downgraded to HTTP', fix: 'Send Strict-Transport-Security with a max-age of at least 15552000 seconds.', httpsOnly: true, owasp: A.crypto, ok: (r) => Number(/max-age=(\d+)/i.exec(r.headers['strict-transport-security'] ?? '')?.[1] ?? 0) >= 86_400 }),
  headerCheck({ id: 'header-nosniff', header: 'X-Content-Type-Options', severity: 'Low', risk: 'Browsers may run a file as a different type than declared', fix: 'Send X-Content-Type-Options: nosniff.', ok: (r) => /nosniff/i.test(r.headers['x-content-type-options'] ?? '') }),
  headerCheck({ id: 'header-framing', header: 'X-Frame-Options / frame-ancestors', severity: 'Medium', risk: 'Other sites can frame the page and trick users into clicking', fix: "Send Content-Security-Policy: frame-ancestors 'self' or X-Frame-Options: SAMEORIGIN.", ok: (r) => /deny|sameorigin/i.test(r.headers['x-frame-options'] ?? '') || /frame-ancestors/i.test(r.headers['content-security-policy'] ?? '') }),
  headerCheck({ id: 'header-referrer', header: 'Referrer-Policy', severity: 'Informational', risk: 'Full page addresses may be sent to other sites by older browsers', fix: 'Send Referrer-Policy: strict-origin-when-cross-origin.', ok: (r) => !!r.headers['referrer-policy'] && !/^unsafe-url$/i.test(r.headers['referrer-policy']) }),
  {
    id: 'cookie-flags', category: 'Cookie security flags', owasp: A.config, title: 'Session cookies carry Secure, HttpOnly and SameSite', mode: 'passive', severity: 'Medium',
    risk: 'Cookies can be read by scripts, sent in clear text or attached to cross-site requests', expected: 'Session cookies are HttpOnly, SameSite and, over HTTPS, Secure',
    steps: ['Read the attributes of the cookies set during the run (values are never recorded)'],
    plan: (inv) => [{ url: inv.baseUrl }],
    async run(c, ctx) {
      const cookies = (await ctx.session.context.cookies(c.url)).filter(isSessionCookie);
      if (!cookies.length) return notApplicable('No session-like cookie was set');
      const https = c.url.startsWith('https:');
      const problems = cookies.flatMap((k) => {
        const lacking = [!k.httpOnly && 'HttpOnly', https && !k.secure && 'Secure', k.sameSite === 'None' && 'SameSite=Lax or Strict'].filter(Boolean);
        return lacking.length ? [`${k.name}: missing ${lacking.join(', ')}`] : [];
      });
      return problems.length
        ? fail(`${problems.length} of ${cookies.length} session cookies are not fully protected`, problems, { title: 'Session cookie without protective attributes', severity: 'Medium', confidence: 'confirmed', cwe: 'CWE-1004', remediation: 'Set HttpOnly, Secure and SameSite=Lax (or Strict) on session cookies.', reproduction: [`Open ${c.url}`, 'Inspect the cookies in the browser developer tools'] })
        : pass(`${cookies.length} session cookie(s) checked`, cookies.map((k) => `${k.name}: HttpOnly=${k.httpOnly}, Secure=${k.secure}, SameSite=${k.sameSite}`));
    },
  },
  {
    id: 'session-id-in-url', category: 'Session handling', owasp: A.auth, title: 'No session identifier in addresses', mode: 'passive', severity: 'High',
    risk: 'Addresses leak through history, logs and referrers', expected: 'Session identifiers never appear in a URL', steps: ['Search all discovered addresses for session parameters'],
    plan: (inv) => [{ url: inv.baseUrl }],
    run: async (_c, { inventory }) => {
      const hits = [...new Set(inventory.pages.flatMap((p) => [p.url, ...p.links]))].filter((u) => /[?&;](jsessionid|phpsessid|sid|session_?id|auth_?token|access_token)=/i.test(u));
      return hits.length
        ? fail(`${hits.length} addresses contain a session parameter`, hits.slice(0, 5).map(redact), { title: 'Session identifier exposed in URL', severity: 'High', confidence: 'suspected', cwe: 'CWE-598', remediation: 'Keep session identifiers in HttpOnly cookies only.', urls: hits.slice(0, 5).map(redact) })
        : pass('No session parameter found in discovered addresses');
    },
  },
  {
    id: 'session-expiration', category: 'Session expiration', owasp: A.auth, title: 'Session cookie lifetime', mode: 'passive', severity: 'Low',
    risk: 'A stolen or forgotten session stays usable for a long time', expected: `Session cookies last at most ${cfg.longSessionDays} days`,
    steps: ['Read the expiry of session cookies', 'Idle timeout needs a manual test because it requires waiting'],
    plan: (inv) => (inv.auth.detected ? [{ url: inv.baseUrl }] : 'The site has no login'),
    async run(c, ctx) {
      const cookies = (await ctx.session.context.cookies(c.url)).filter(isSessionCookie);
      if (!cookies.length) return notApplicable('No session-like cookie was set');
      const long = cookies.filter((k) => k.expires > 0 && k.expires * 1000 - Date.now() > cfg.longSessionDays * 86_400_000);
      return long.length
        ? fail('Session cookies are long-lived', long.map((k) => `${k.name}: expires in ${Math.round((k.expires * 1000 - Date.now()) / 86_400_000)} days`), { title: 'Session cookie has a long lifetime', severity: 'Low', confidence: 'suspected', cwe: 'CWE-613', remediation: 'Shorten the session lifetime and enforce an idle timeout on the server.' })
        : pass('Cookie lifetimes are reasonable. The server-side idle timeout was not tested');
    },
  },
  {
    id: 'login-transport', category: 'Authentication controls', owasp: A.auth, title: 'Credentials are sent over HTTPS to the same site', mode: 'passive', severity: 'High',
    risk: 'Passwords can be intercepted', expected: 'Login forms post to an HTTPS address', steps: ['Inspect the action of each login form'],
    plan: (inv) => {
      if (isLoopback(new URL(inv.origin).hostname)) return 'The target runs on this computer (loopback)';
      const t = inv.pages.flatMap((p) => p.forms.filter((f) => ['login', 'registration'].includes(f.kind)).map((f) => ({ url: p.url, params: { action: f.action, method: f.method } })));
      return t.length ? t : 'No login form was found';
    },
    run: async (c) => {
      if (c.params.method === 'get') return fail('The login form uses GET', [`Form on ${c.url} uses method GET`], { title: 'Login form sends credentials in the URL', severity: 'High', confidence: 'suspected', cwe: 'CWE-598', remediation: 'Submit credentials with POST.' });
      return c.params.action.startsWith('https:')
        ? pass('The form targets an HTTPS address')
        : fail('The form targets an HTTP address', [`Form action: ${c.params.action}`], { title: 'Credentials are sent without encryption', severity: 'High', confidence: 'confirmed', cwe: 'CWE-319', remediation: 'Serve the login page and its target over HTTPS only.' });
    },
  },
  {
    id: 'anonymous-access', category: 'Authorization', owasp: A.access, title: 'Private page refuses signed-out visitors', mode: 'passive', severity: 'High',
    risk: 'Private data is readable without an account', expected: 'A login form, HTTP 401 or HTTP 403', steps: ['Open the page in a signed-out browser context'],
    plan: (inv) => (privatePages(inv).length ? privatePages(inv).slice(0, 8).map((p) => ({ url: p.url })) : NEEDS_LOGIN),
    async run(c, ctx) {
      ctx.scope.assert(c.url);
      const { required, evidence } = await withPage(ctx, (page) => requiresLogin(page, c.url));
      return required
        ? pass(evidence)
        : fail('The page is readable without signing in', [evidence], { title: 'Private page is available without authentication', severity: 'High', confidence: 'suspected', cwe: 'CWE-306', remediation: 'Check the session on the server for every private route.', reproduction: [`Open ${c.url} in a private browser window`] });
    },
  },
  {
    id: 'private-page-caching', category: 'Insecure caching', owasp: A.config, title: 'Private page is not stored by caches', mode: 'passive', severity: 'Low',
    risk: 'Private content stays readable on shared computers or proxies', expected: 'Cache-Control contains no-store', steps: ['Request the page signed in', 'Read Cache-Control'],
    plan: (inv) => (privatePages(inv).length ? privatePages(inv).slice(0, cfg.maxHeaderPages).map((p) => ({ url: p.url })) : NEEDS_LOGIN),
    async run(c, ctx) {
      const r = await ctx.client.cached(c.url);
      if (r.status !== 200) return blocked(`The page answered HTTP ${r.status} to a direct request`);
      const value = r.headers['cache-control'] ?? '(absent)';
      return /no-store/i.test(value) ? pass(`Cache-Control: ${value}`) : fail(`Cache-Control: ${value}`, [`${c.url} -> Cache-Control: ${value}`], { title: 'Private pages may be cached', severity: 'Low', confidence: 'confirmed', cwe: 'CWE-525', remediation: 'Send Cache-Control: no-store on pages with private data.' });
    },
  },
  {
    id: 'csrf-protection', category: 'CSRF protection', owasp: A.access, title: 'State-changing form is protected against cross-site requests', mode: 'passive', severity: 'Medium',
    risk: 'Another site can submit the form on behalf of a signed-in user', expected: 'An anti-CSRF token or SameSite session cookies', steps: ['Look for an anti-CSRF field', 'Check the SameSite attribute of session cookies'],
    plan: (inv) => {
      const t = inv.pages.flatMap((p) => p.forms.filter((f) => f.method === 'post' && !['login', 'search'].includes(f.kind)).map((f) => ({ url: p.url, params: { form: f.name, token: String(f.hasCsrfField) }, title: `: ${f.name}` })));
      return t.length ? t.slice(0, 10) : 'No POST form was discovered';
    },
    async run(c, ctx) {
      if (c.params.token === 'true') return pass('The form contains an anti-CSRF field');
      const cookies = (await ctx.session.context.cookies(c.url)).filter(isSessionCookie);
      if (!cookies.length) return notApplicable('No session cookie exists, so there is no session to misuse');
      if (cookies.every((k) => k.sameSite !== 'None')) return pass('No token field, but session cookies are SameSite (or default to Lax in Chromium)');
      return fail('No anti-CSRF field and the session cookie is SameSite=None', [`Form "${c.params.form}" has no recognised token field`, ...cookies.map((k) => `${k.name}: SameSite=${k.sameSite}`)], { title: 'Form may be open to cross-site request forgery', severity: 'Medium', confidence: 'suspected', cwe: 'CWE-352', remediation: 'Add a per-session anti-CSRF token and set SameSite=Lax on the session cookie. Tokens sent by header are not visible to this check.' });
    },
  },
  {
    id: 'sensitive-information', category: 'Sensitive information exposure', owasp: A.config, title: 'No secrets in page source', mode: 'passive', severity: 'High',
    risk: 'Published keys or connection strings give direct access to systems', expected: 'Page source contains no keys, tokens or connection strings', steps: ['Search the source of discovered pages for secret formats'],
    plan: (inv) => [{ url: inv.baseUrl, params: { urls: JSON.stringify(inv.pages.slice(0, 20).map((p) => p.url)) } }],
    async run(c, ctx) {
      const hits: string[] = [];
      let read = 0;
      for (const url of JSON.parse(c.params.urls) as string[]) {
        if (!ctx.scope.check(url).allowed) continue;
        const r = await ctx.client.cached(url);
        read++;
        for (const [name, re] of SECRETS) if (re.test(r.body)) hits.push(`${url}: ${name} format (value withheld)`);
      }
      return hits.length
        ? fail(`${hits.length} possible secret(s)`, hits, { title: 'Possible secret in page source', severity: 'High', confidence: 'suspected', cwe: 'CWE-200', remediation: 'Remove the value from the page, revoke it and move it to server-side configuration.' })
        : pass(`${read} pages searched`);
    },
  },
  {
    id: 'error-leakage', category: 'Error-message information leakage', owasp: A.exceptional, title: 'Error page reveals no internals', mode: 'passive', severity: 'Medium',
    risk: 'Stack traces help an attacker plan', expected: 'A generic error page', steps: ['Request an address that does not exist', 'Look for stack traces or database errors'],
    plan: (inv) => [{ url: `${inv.origin}/aata-not-a-page` }],
    async run(c, ctx) {
      const r = await ctx.anonymous.get(c.url);
      const hit = STACK_TRACE.exec(r.body) ?? DB_ERRORS.exec(r.body);
      return hit ? fail('Internal details are shown', [`HTTP ${r.status}: "${hit[0].slice(0, 120)}"`], leakFinding) : pass(`HTTP ${r.status} without internal details`);
    },
  },
  {
    id: 'mixed-content', category: 'Mixed content', owasp: A.crypto, title: 'Secure pages load no insecure resources', mode: 'passive', severity: 'Medium',
    risk: 'Insecure resources can be replaced in transit', expected: 'All resources use HTTPS', steps: ['Review the requests recorded during discovery'],
    plan: (inv) => (inv.origin.startsWith('https:') ? [{ url: inv.baseUrl }] : 'The site is not served over HTTPS'),
    run: async (_c, { inventory }) => {
      const hits = inventory.pages.flatMap((p) => p.insecureResources.map((r) => `${p.url} requests ${r}`));
      return hits.length ? fail(`${hits.length} insecure request(s)`, hits.slice(0, 10), { title: 'Mixed content', severity: 'Medium', confidence: 'confirmed', cwe: 'CWE-311', remediation: 'Load every resource over HTTPS.' }) : pass('No insecure request was recorded');
    },
  },
  {
    id: 'api-exposure', category: 'Exposed API endpoints', owasp: A.access, title: 'Signed-in API refuses anonymous requests', mode: 'passive', severity: 'High',
    risk: 'Data is readable without an account', expected: 'HTTP 401, 403 or a redirect', steps: ['Repeat an API request seen while signed in, without the session cookies'],
    plan: (inv) => {
      const calls = new Map(privatePages(inv).flatMap((p) => p.apiCalls).filter((a) => a.method === 'GET' && a.status === 200 && /json/i.test(a.contentType)).map((a) => [urlTemplate(a.url), a]));
      return calls.size ? [...calls.values()].slice(0, 10).map((a) => ({ url: a.url })) : 'No JSON endpoint was seen on private pages';
    },
    async run(c, ctx) {
      const r = await ctx.anonymous.get(c.url);
      return r.status === 200 && /json/i.test(r.headers['content-type'] ?? '')
        ? fail('The endpoint returns JSON without a session', [`GET ${c.url} without cookies -> 200, ${r.body.length} characters (content withheld)`], { title: 'API endpoint used by private pages answers anonymously', severity: 'High', confidence: 'suspected', cwe: 'CWE-306', remediation: 'Require the session on the endpoint, or confirm that its data is meant to be public.', reproduction: [`Run: curl -s ${c.url}`] })
        : pass(`HTTP ${r.status} without a session`);
    },
  },

  // --- Active checks: only with explicit approval --------------------------------------------------
  {
    id: 'reflected-input', category: 'Reflected XSS indicators', owasp: A.injection, title: 'Input is encoded when echoed', mode: 'active', severity: 'High',
    risk: 'Attackers can run script in a visitor’s browser through a crafted link', expected: 'Markup in a parameter is shown as text', steps: ['Send a harmless unknown HTML element in one parameter', 'Check whether the browser creates that element'],
    plan: (inv) => paramPlan(inv, '<aata-probe id=...>'),
    async run(c, ctx) {
      const id = `aata${randomBytes(4).toString('hex')}`;
      const element = `<aata-probe id=${id}></aata-probe>`;
      // Plain markup first: quotes can trigger unrelated errors that would hide the reflection.
      for (const value of [element, `"'>${element}`]) {
        const url = withParam(c.url, c.params.param, value);
        ctx.scope.assert(url);
        const created = await withPage(ctx, async (page) => {
          await page.goto(url, { waitUntil: 'domcontentloaded' });
          await settle(page);
          return (await page.locator(`aata-probe[id="${id}"]`).count()) > 0;
        });
        if (created) {
          return fail('Markup from the parameter became part of the page', [`Parameter "${c.params.param}" created an <aata-probe> element in the page`], { title: `HTML injection through "${c.params.param}"`, severity: 'High', confidence: 'confirmed', cwe: 'CWE-79', remediation: 'Encode output for its HTML context and add a Content-Security-Policy.', reproduction: [`Open ${url}`, 'Inspect the page for the aata-probe element'] });
        }
      }
      return pass('The markup was not interpreted');
    },
  },
  {
    id: 'sql-injection', category: 'SQL injection indicators', owasp: A.injection, title: 'Quotes in input do not reach the database unescaped', mode: 'active', severity: 'Critical',
    risk: 'Attackers can read or change the database', expected: 'The same behaviour as for ordinary input', steps: ['Send a single quote', 'Send one always-true and one always-false read-only condition', 'Compare the responses'],
    plan: (inv) => paramPlan(inv, "', ' AND '1'='1, ' AND '1'='2"),
    async run(c, ctx) {
      const { param } = c.params;
      const base = new URL(c.url).searchParams.get(param) || 'test';
      const send = async (v: string) => {
        const r = await ctx.anonymous.get(withParam(c.url, param, v));
        // The echoed input itself must not count as a difference.
        const text = [v, encodeURIComponent(v), v.replaceAll("'", '&#39;'), v.replaceAll("'", '&#x27;'), v.replaceAll("'", '&apos;')].reduce((b, x) => b.replaceAll(x, ''), r.body);
        return { ...r, text };
      };
      const plain = await send(base);
      const quote = await send(`${base}'`);
      const finding = (confidence: 'suspected' | 'confirmed', title: string): FindingDraft => ({ title, severity: confidence === 'confirmed' ? 'Critical' : 'High', confidence, cwe: 'CWE-89', remediation: 'Use parameterised queries for this parameter and return generic errors.', reproduction: [`Open ${withParam(c.url, param, `${base}'`)}`] });
      const error = DB_ERRORS.exec(quote.body);
      if (error && !DB_ERRORS.test(plain.body)) return fail('A single quote triggers a database error', [`HTTP ${quote.status}: "${error[0].slice(0, 120)}"`], finding('suspected', `Possible SQL injection through "${param}"`));
      const yes = await send(`${base}' AND '1'='1`);
      const no = await send(`${base}' AND '1'='2`);
      const near = (a: string, b: string) => Math.abs(a.length - b.length) <= Math.max(20, a.length * 0.02);
      if (plain.status === 200 && yes.status === 200 && near(plain.text, yes.text) && (no.status !== 200 || !near(yes.text, no.text)) && !near(plain.text, quote.text)) {
        return fail('True and false conditions change the response', [`Baseline ${plain.text.length} characters, true ${yes.text.length}, false ${no.text.length}`], finding('suspected', `Possible SQL injection through "${param}"`));
      }
      return pass('No database error and no conditional difference');
    },
  },
  {
    id: 'input-handling', category: 'Input validation', owasp: A.exceptional, title: 'Unusual input causes no server error', mode: 'active', severity: 'Medium',
    risk: 'Unhandled input can expose details or disturb the service', expected: 'A normal page or a 4xx response', steps: ['Send 1000 characters', 'Send punctuation and non-Latin characters'],
    plan: (inv) => paramPlan(inv, '1000 x "a"; <>;|&%00 漢字'),
    async run(c, ctx) {
      const evidence: string[] = [];
      let leak = false;
      for (const [label, value] of [['1000 characters', 'a'.repeat(1_000)], ['special characters', '<>;|&${7*7}%漢字']]) {
        const r = await ctx.anonymous.get(withParam(c.url, c.params.param, value));
        leak ||= STACK_TRACE.test(r.body);
        if (r.status >= 500) evidence.push(`${label} -> HTTP ${r.status}${STACK_TRACE.test(r.body) ? ' with a stack trace' : ''}`);
      }
      return evidence.length ? fail('Unusual input causes a server error', evidence, leak ? leakFinding : { title: `Server error on unusual input in "${c.params.param}"`, severity: 'Low', confidence: 'confirmed', cwe: 'CWE-20', remediation: 'Validate the parameter on the server and answer with HTTP 400.' }) : pass('Handled without a server error');
    },
  },
  {
    id: 'open-redirect', category: 'Open redirects', owasp: A.access, title: 'Redirect parameter refuses other sites', mode: 'active', severity: 'Medium',
    risk: 'Trusted links can lead to phishing sites', expected: 'External addresses are ignored', steps: ['Set the parameter to https://example.org/', 'Read the Location header without following it'],
    plan: (inv) => {
      const t = new Map<string, Target>();
      for (const l of new Set(inv.pages.flatMap((p) => [p.url, ...p.links])))
        for (const param of new URL(l).searchParams.keys()) if (REDIRECT_PARAM.test(param) && !isUnsafeLink(l)) t.set(`${new URL(l).pathname}|${param}`, { url: l, params: { param }, testData: `${param} = https://example.org/` });
      return t.size ? [...t.values()].slice(0, cfg.maxInjectionTargets) : 'No redirect-style parameter was discovered';
    },
    async run(c, ctx) {
      const url = withParam(c.url, c.params.param, 'https://example.org/');
      const r = await ctx.anonymous.get(url);
      const location = r.headers.location ?? '';
      return r.status >= 300 && r.status < 400 && /^(https?:)?\/\/example\.org/i.test(location)
        ? fail('The site redirects to an address chosen by the visitor', [`HTTP ${r.status}, Location: ${location}`], { title: `Open redirect through "${c.params.param}"`, severity: 'Medium', confidence: 'confirmed', cwe: 'CWE-601', remediation: 'Accept only relative paths or a list of known destinations.', reproduction: [`Run: curl -sI "${url}"`] })
        : pass(`HTTP ${r.status}, no external redirect`);
    },
  },
  {
    id: 'cors', category: 'CORS configuration', owasp: A.config, title: 'Unknown origins are not trusted', mode: 'active', severity: 'High',
    risk: 'Another site can read responses with the visitor’s session', expected: 'An unknown Origin is not reflected together with credentials', steps: ['Send Origin: https://aata-origin.example', 'Read the Access-Control headers'],
    plan: (inv) => [inv.baseUrl, ...new Set(inv.pages.flatMap((p) => p.apiCalls.filter((a) => a.method === 'GET').map((a) => a.url)))].slice(0, 6).map((url) => ({ url })),
    async run(c, ctx) {
      const origin = 'https://aata-origin.example';
      const r = await ctx.client.get(c.url, { Origin: origin });
      const allow = r.headers['access-control-allow-origin'];
      const credentials = r.headers['access-control-allow-credentials'] === 'true';
      const evidence = [`Access-Control-Allow-Origin: ${allow ?? '(absent)'}, Allow-Credentials: ${credentials}`];
      return allow === origin
        ? fail('An arbitrary origin is reflected', evidence, { title: 'CORS policy trusts any origin', severity: credentials ? 'High' : 'Low', confidence: 'confirmed', cwe: 'CWE-942', remediation: 'Compare the Origin header with a fixed list and never reflect it.', reproduction: [`Run: curl -sI -H "Origin: ${origin}" ${c.url}`] })
        : pass('The origin is not reflected', evidence);
    },
  },
  {
    id: 'directory-listing', category: 'Directory listing', owasp: A.config, title: 'Folders do not list their files', mode: 'active', severity: 'Medium',
    risk: 'Visitors can find files that were not meant to be linked', expected: 'HTTP 403, 404 or a normal page', steps: ['Request the parent folders of discovered addresses'],
    plan: (inv) => {
      const dirs = new Set(inv.pages.flatMap((p) => [...p.links, ...p.downloads]).map((l) => new URL(l)).filter((u) => u.origin === inv.origin).map((u) => u.pathname.replace(/[^/]*$/, '')).filter((d) => d !== '/'));
      return [...dirs, '/images/', '/assets/', '/uploads/'].filter((d, i, a) => a.indexOf(d) === i).slice(0, 8).map((d) => ({ url: inv.origin + d }));
    },
    async run(c, ctx) {
      const r = await ctx.anonymous.get(c.url);
      return r.status === 200 && /<title>\s*(Index of|Directory listing)|<h1>\s*Index of|\[To Parent Directory\]/i.test(r.body)
        ? fail('The folder lists its files', [`GET ${c.url} -> 200 with a directory index`], { title: 'Directory listing is enabled', severity: 'Medium', confidence: 'confirmed', cwe: 'CWE-548', remediation: 'Turn off automatic directory indexes in the web server.' })
        : pass(`HTTP ${r.status}, no listing`);
    },
  },
  {
    id: 'exposed-files', category: 'Sensitive information exposure', owasp: A.config, title: 'Internal files are not published', mode: 'active', severity: 'High',
    risk: 'Configuration, source history or API descriptions become public', expected: 'HTTP 403 or 404', steps: ['Request one well-known address'],
    plan: (inv) => cfg.exposurePaths.map((p) => ({ url: inv.origin + p, params: { path: p }, title: `: ${p}` })),
    async run(c, ctx) {
      const r = await ctx.anonymous.get(c.url);
      const signature: Record<string, RegExp> = {
        '/.git/HEAD': /^ref: refs\//, '/.env': /^[A-Z][A-Z0-9_]*=/m, '/swagger.json': /"(swagger|openapi)"\s*:/, '/openapi.json': /"openapi"\s*:/, '/v3/api-docs': /"openapi"\s*:/, '/actuator': /"_links"\s*:/, '/server-status': /Apache Server Status/i,
      };
      if (r.status !== 200 || !signature[c.params.path].test(r.body)) return pass(`HTTP ${r.status}, not exposed`);
      const secret = /git|env/.test(c.params.path);
      return fail('The file is publicly readable', [`GET ${c.url} -> 200 with the expected file format (content withheld)`], { title: `${c.params.path} is publicly readable`, severity: secret ? 'High' : 'Informational', confidence: 'confirmed', cwe: 'CWE-538', remediation: secret ? 'Block the path, then replace every secret it contains.' : 'Confirm that this description is meant to be public.' });
    },
  },
  {
    id: 'rate-limiting', category: 'Rate limiting', owasp: A.design, title: 'Repeated requests are limited', mode: 'active', severity: 'Informational',
    risk: 'Without limits, automated abuse is easier', expected: 'HTTP 429 or rate-limit headers', steps: [`Send ${cfg.rateLimitProbeCount} spaced GET requests to an ordinary page (never to the login)`],
    plan: (inv) => [{ url: inv.baseUrl }],
    async run(c, ctx) {
      for (let i = 0; i < cfg.rateLimitProbeCount; i++) {
        const r = await ctx.anonymous.get(c.url);
        const header = Object.keys(r.headers).find((h) => /^(x-)?ratelimit/i.test(h));
        if (r.status === 429 || header) return pass(r.status === 429 ? `HTTP 429 after ${i + 1} requests` : `Sends the ${header} header`);
      }
      return fail('No limit was seen at this very low rate', [`${cfg.rateLimitProbeCount} requests, no HTTP 429 and no rate-limit header`], { title: 'No rate limiting observed', severity: 'Informational', confidence: 'suspected', cwe: 'CWE-770', remediation: 'Confirm that login, password reset and costly endpoints are rate limited. This check deliberately sends too few requests to prove that they are not.' });
    },
  },
  {
    id: 'idor', category: 'IDOR indicators', owasp: A.access, title: 'One account cannot read another account’s record', mode: 'active', severity: 'High',
    risk: 'Users can read each other’s data', expected: 'HTTP 403, 404 or a redirect', preconditions: ['Two approved test accounts', 'AGENT_OWNED_RECORD_URLS lists records owned by the first account'], steps: ['Sign in as the second test account', 'Open a record owned by the first test account'],
    plan: (inv) => (inv.auth.detected ? [{ url: inv.auth.loginUrl ?? inv.baseUrl }] : 'The site has no login'),
    async run(_c, ctx) {
      if (!ctx.secondCredentials || !ctx.ownedRecordUrls.length) return blocked('Needs AGENT_SECOND_USERNAME, AGENT_SECOND_PASSWORD and AGENT_OWNED_RECORD_URLS');
      return withPage(ctx, async (page, context) => {
        const problem = await signIn(page, ctx, ctx.secondCredentials!);
        if (problem) return blocked(problem);
        const readable: string[] = [];
        for (const url of ctx.ownedRecordUrls) {
          ctx.scope.assert(url);
          const owner = await ctx.client.get(url);
          const other = await context.request.get(url, { maxRedirects: 0 });
          if (owner.status === 200 && other.status() === 200 && Math.abs((await other.text()).length - owner.body.length) <= owner.body.length * 0.05) readable.push(url);
        }
        return readable.length
          ? fail('The second account can open the record', readable.map((u) => `${u}: HTTP 200 for both accounts with a similar size`), { title: 'Record is readable by another account', severity: 'High', confidence: 'suspected', cwe: 'CWE-639', remediation: 'Check the ownership of the record on the server for every request.', urls: readable })
          : pass(`${ctx.ownedRecordUrls.length} record(s) refused`);
      });
    },
  },
  {
    id: 'stored-input', category: 'Stored XSS indicators', owasp: A.injection, title: 'Saved input is encoded when shown', mode: 'stored-input', severity: 'High',
    risk: 'Saved script runs for every visitor', expected: 'Saved markup is shown as text', preconditions: ['Test environment', 'Approval to store test data'], steps: ['Submit a harmless unknown HTML element', 'Reload the page and check whether the browser creates that element'],
    plan: (inv) => {
      const t = inv.pages.flatMap((p) => p.forms.map((f, i) => ({ p, f, i })).filter(({ f }) => f.kind === 'generic' && f.method !== 'get' && f.submit && f.fields.some((x) => ['text', 'textarea'].includes(x.type) && x.locator)).map(({ p: page, f, i }) => ({ url: page.url, params: { form: String(i) }, title: `: ${f.name}`, testData: '<aata-probe id="...">' })));
      return t.length ? t.slice(0, cfg.maxStoredXssForms) : 'No suitable form was discovered';
    },
    async run(c, ctx) {
      const page = ctx.inventory.pages.find((p) => p.url === c.url);
      const form = page?.forms[Number(c.params.form)];
      if (!form) return blocked('The form is no longer in the inventory');
      ctx.scope.assert(c.url);
      ctx.scope.assert(form.action);
      return page.access === 'private' ? storedInput(await ctx.session.newPage(), c.url, form) : withPage(ctx, (p) => storedInput(p, c.url, form));
    },
  },
  {
    id: 'session-rotation', category: 'Session handling', owasp: A.auth, title: 'Signing in issues a new session identifier', mode: 'active', severity: 'Medium',
    risk: 'An attacker who planted a session identifier shares the login', expected: 'The session cookie changes at sign-in', preconditions: ['Test account'], steps: ['Open the login page signed out', 'Sign in', 'Compare cookie fingerprints (values are never recorded)'],
    plan: (inv) => (inv.auth.status === 'authenticated' ? [{ url: inv.auth.loginUrl! }] : 'No signed-in session was available'),
    async run(_c, ctx) {
      if (!ctx.credentials) return blocked('The test account is not available');
      return withPage(ctx, async (page, context) => {
        ctx.scope.assert(ctx.inventory.auth.loginUrl!);
        await page.goto(ctx.inventory.auth.loginUrl!);
        const before = new Map((await context.cookies()).filter(isSessionCookie).map((k) => [k.name, digest(k.value)]));
        const problem = await signIn(page, ctx, ctx.credentials!);
        if (problem) return blocked(problem);
        if (!before.size) return pass('No session cookie exists before sign-in');
        const same = (await context.cookies()).filter((k) => before.get(k.name) === digest(k.value)).map((k) => k.name);
        return same.length ? fail('The session cookie did not change', same.map((n) => `${n}: same value before and after sign-in`), { title: 'Session identifier is not renewed at sign-in', severity: 'Medium', confidence: 'suspected', cwe: 'CWE-384', remediation: 'Create a new session identifier after every successful sign-in.' }) : pass('The session cookie changed at sign-in');
      });
    },
  },
  {
    // Last on purpose: some sites end every session of the account at logout.
    id: 'logout-invalidation', category: 'Logout invalidation', owasp: A.auth, title: 'A copied session stops working after logout', mode: 'active', severity: 'Medium',
    risk: 'A stolen session stays usable after the user signs out', expected: 'The old session is refused', preconditions: ['Test account', 'A logout control'], steps: ['Sign in on a separate context', 'Keep a copy of the session in memory', 'Log out', 'Open a private page with the copy'],
    plan: (inv) => (inv.auth.status === 'authenticated' && privatePages(inv).length ? [{ url: privatePages(inv)[0].url }] : 'No signed-in session was available'),
    async run(c, ctx) {
      if (!ctx.credentials) return blocked('The test account is not available');
      ctx.scope.assert(c.url);
      return withPage(ctx, async (page, context) => {
        const problem = await signIn(page, ctx, ctx.credentials!);
        if (problem) return blocked(problem);
        const copy = await context.storageState();
        const logout = await findLogout(page);
        if (!logout) return blocked('No logout control was found');
        await logout.click();
        await settle(page);
        const replay = await ctx.session.browser.newContext({ storageState: copy });
        try {
          const { required, evidence } = await requiresLogin(await replay.newPage(), c.url);
          return required
            ? pass(`The copied session was refused: ${evidence}`)
            : fail('The copied session still works', [`After logout, ${c.url} with the copied session: ${evidence}`], { title: 'Session stays valid after logout', severity: 'Medium', confidence: 'confirmed', cwe: 'CWE-613', remediation: 'Delete the session on the server at logout, not only the cookie.' });
        } finally {
          await replay.close();
        }
      });
    },
  },
];

const leakFinding: FindingDraft = { title: 'Error responses reveal internal details', severity: 'Medium', confidence: 'confirmed', cwe: 'CWE-209', remediation: 'Show a generic error page and write details to the server log only.' };

async function storedInput(page: Page, url: string, form: FormInfo): Promise<Outcome> {
  const id = `aata${randomBytes(4).toString('hex')}`;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    for (const f of form.fields) {
      if (!f.locator) continue;
      const target = toLocator(page, f.locator);
      const markup = `<aata-probe id="${id}">aata</aata-probe>`;
      if (['text', 'textarea'].includes(f.type) && (!f.maxLength || f.maxLength >= markup.length) && !f.pattern) await target.fill(markup);
      else {
        const v = validValue(f);
        if (v === undefined) continue;
        if (f.tag === 'select') await target.selectOption(v);
        else if (['checkbox', 'radio'].includes(f.type)) await target.check();
        else await target.fill(v);
      }
    }
    await toLocator(page, form.submit!).click();
    await settle(page);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await settle(page);
    const created = await page.locator(`aata-probe[id="${id}"]`).count();
    return created
      ? fail('Saved markup became part of the page', [`Reloading ${url} shows an <aata-probe> element with the submitted id`], { title: `Stored HTML injection through "${form.name}"`, severity: 'High', confidence: 'confirmed', cwe: 'CWE-79', remediation: 'Encode saved values when they are displayed. Remove the test record that contains "aata-probe".' })
      : pass('The markup was not interpreted on the same page. Other pages that show this data were not checked');
  } finally {
    await page.close();
  }
}

type TlsResult = { protocol: string; authorized: boolean; authError?: string; validTo: string } | { error: string };

function tlsProbe(host: string, port: number, options: tls.ConnectionOptions = {}): Promise<TlsResult> {
  return new Promise((resolve) => {
    let socket: tls.TLSSocket;
    try {
      // Certificate errors are the thing being measured, so the handshake must complete regardless. Nothing is sent.
      socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: 10_000, ...options });
    } catch (e) {
      return resolve({ error: (e as Error).message });
    }
    socket.once('secureConnect', () => {
      resolve({ protocol: socket.getProtocol() ?? 'unknown', authorized: socket.authorized, authError: socket.authorizationError ? String(socket.authorizationError) : undefined, validTo: socket.getPeerCertificate().valid_to });
      socket.end();
    });
    socket.once('timeout', () => socket.destroy(new Error('timeout')));
    socket.once('error', (e) => resolve({ error: e.message }));
  });
}
