// The safety limits of security testing. Generated checks reach the website only through these classes.
import { fail, readJson, writeJson } from '../../test-website/scripts/lib.mjs';

export const LIMITS = { gapMs: 250, requests: 600, pageRequests: 6_000, timeoutMs: 15_000 };

export function recordScope(run, { mode, authorizedBy, excludedPaths = [], extraHosts = [], activeOnProduction }) {
  if (!['passive', 'active', 'none'].includes(mode)) fail('--mode is passive, active or none');
  if (mode !== 'none' && !authorizedBy?.trim()) fail('--authorized-by is missing. Record it only after a clear yes from the user.');
  if (mode === 'active' && run.info.environment === 'production' && !activeOnProduction) fail('Active checks on production need a second clear yes, and then --active-on-production.');
  // Git Bash on Windows turns "/admin" into "C:/Program Files/Git/admin", so a path may be given without its first slash.
  const bad = excludedPaths.find((p) => /^[a-z]:|:\/\/|\\/i.test(p));
  if (bad) fail(`Give --exclude-path without the first slash, for example "admin". Received: ${bad}`);
  excludedPaths = excludedPaths.map((p) => `/${p.replace(/^\/+/, '')}`);
  const scope = {
    mode,
    authorizedBy: mode === 'none' ? undefined : authorizedBy.trim(),
    recordedAt: new Date().toISOString(),
    environment: run.info.environment,
    // Hosts are exact. A domain never includes its subdomains.
    hosts: [new URL(run.info.url).host, ...extraHosts],
    excludedPaths,
    submitData: mode === 'active' && run.info.allowFormSubmission && run.info.environment !== 'production',
  };
  writeJson(run, 'security/scope.json', scope);
  console.log(JSON.stringify(scope, null, 2));
}

export function openScope(run) {
  const scope = readJson(run, 'security/scope.json');
  if (!scope) fail('No security scope is recorded. See the security-scope-validation skill.');
  if (!['passive', 'active'].includes(scope.mode) || !scope.authorizedBy) fail('Security testing is not authorized for this run.');
  return new Scope(scope, knownAddresses(run));
}

/** Passive checks may only request what a visitor already saw. */
function knownAddresses(run) {
  const { pages = [], apis = [] } = readJson(run, 'discovery/inventory.json', {});
  const list = [run.info.url, ...['/robots.txt', '/sitemap.xml', '/.well-known/security.txt'].map((p) => new URL(p, run.info.url).href), ...pages.map((p) => p.url), ...apis.map((a) => a.url)];
  return new Set(list.filter((u) => URL.canParse(u, run.info.url)).map((u) => addressKey(new URL(u, run.info.url).href)));
}
/** http and https count as the same address, so that a check can test the redirect to https. */
const addressKey = (url) => {
  const u = new URL(url);
  return `${u.host}${u.pathname}${u.search}`;
};

const under = (path, prefix) => {
  const base = prefix.replace(/\/+$/, '').toLowerCase();
  return !base || path === base || path.startsWith(`${base}/`);
};

export class Scope {
  sent = 0;
  pageRequests = 0;
  #next = 0;
  constructor(record, known = new Set()) {
    this.record = record;
    this.known = known;
  }

  /** Returns the reason why an address must not be requested, or undefined. */
  problem(url, mode) {
    if (!URL.canParse(url)) return 'not a valid address';
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return `${u.protocol} is not supported`;
    if (!this.record.hosts.includes(u.host)) return `${u.host} is not an approved host`;
    // Compared as written and decoded, so that /%61dmin does not get past an exclusion of /admin.
    let path = u.pathname;
    for (let i = 0; i < 3; i++) {
      const plain = path.toLowerCase().replace(/\/{2,}/g, '/');
      if (this.record.excludedPaths.some((p) => under(plain, p))) return `${u.pathname} is excluded`;
      try {
        path = decodeURIComponent(path);
      } catch {
        break;
      }
    }
    if (mode === 'passive' && !this.known.has(addressKey(url))) return `${u.pathname} is not in the inventory, so only an active check may request it`;
    return undefined;
  }

  assert(url, mode) {
    const reason = this.problem(url, mode);
    if (reason) throw new Error(`Blocked by scope: ${reason}`);
  }

  async slot() {
    if (this.sent >= LIMITS.requests) throw new Error(`The limit of ${LIMITS.requests} security requests was reached.`);
    this.sent++;
    const at = Math.max(Date.now(), this.#next);
    this.#next = at + LIMITS.gapMs;
    await new Promise((r) => setTimeout(r, at - Date.now()));
  }
}

/** HTTP client for one check. It never follows redirects, so it cannot be led out of the scope. */
export class ScopedClient {
  #request;
  #scope;
  #mode;
  constructor(request, scope, mode) {
    this.#request = request;
    this.#scope = scope;
    this.#mode = mode;
  }

  get(url, headers) {
    return this.send('GET', url, { headers });
  }

  async send(method, url, { headers = {}, data, form } = {}) {
    this.#scope.assert(url, this.#mode);
    if (!['GET', 'HEAD', 'OPTIONS', 'POST'].includes(method)) throw new Error(`Blocked by scope: ${method} is never sent`);
    if (method === 'POST' && !(this.#mode === 'active' && this.#scope.record.submitData)) throw new Error('Blocked by scope: sending data is not approved for this run');
    if (this.#mode === 'passive' && (Object.keys(headers).length || !['GET', 'HEAD'].includes(method))) throw new Error('Blocked by scope: a passive check sends ordinary requests only');
    await this.#scope.slot();
    const r = await this.#request.fetch(url, { method, headers, data, form, maxRedirects: 0, timeout: LIMITS.timeoutMs, failOnStatusCode: false });
    const type = r.headers()['content-type'] ?? '';
    const body = !type || /text|json|xml|javascript/i.test(type) ? (await r.text().catch(() => '')).slice(0, 1_000_000) : '';
    const cookies = r.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value.replace(/^([^=;]+=)[^;]*/, '$1[value]'));
    const result = { url, status: r.status(), headers: r.headers(), cookies, body };
    delete result.headers['set-cookie'];
    await r.dispose();
    return result;
  }
}

/**
 * Applies the scope to a browser page. Chromium pauses every request, including each redirect, before it is sent.
 * Files from other hosts (fonts, scripts) may load, but the page may not navigate there.
 */
export async function guardPage(page, scope, mode) {
  const cdp = await page.context().newCDPSession(page);
  const main = (await cdp.send('Page.getFrameTree')).frameTree.frame.id;
  page.on('popup', (p) => void p.close().catch(() => undefined));
  const blocked = [];
  cdp.on('Fetch.requestPaused', ({ requestId, request, resourceType, frameId }) => {
    const own = URL.canParse(request.url) && scope.record.hosts.includes(new URL(request.url).host);
    const navigation = resourceType === 'Document' && frameId === main;
    let reason = own || navigation ? scope.problem(request.url, navigation ? mode : undefined) : undefined;
    if (!reason && own && !['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !(mode === 'active' && scope.record.submitData)) reason = `${request.method} is not approved`;
    if (!reason && own && ++scope.pageRequests > LIMITS.pageRequests) reason = 'the limit of page requests was reached';
    if (reason) blocked.push(`${request.method} ${request.url.split('?')[0]}: ${reason}`);
    (reason ? cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }) : cdp.send('Fetch.continueRequest', { requestId })).catch(() => undefined);
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });
  return blocked;
}
