import type { APIRequestContext } from 'playwright';
import { securityConfig } from '../../config/security.config';
import type { SecurityScope } from '../types';

export class ScopeError extends Error {
  override name = 'ScopeError';
}

const underPath = (path: string, prefix: string) => prefix === '/' || path === prefix.replace(/\/$/, '') || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

/** Decides whether one URL may be touched. Hosts are matched exactly: a domain never implies its subdomains. */
export class ScopeValidator {
  constructor(readonly scope: SecurityScope) {}

  check(url: string): { allowed: boolean; reason?: string } {
    if (!this.scope.authorized) return { allowed: false, reason: 'security testing is not authorized' };
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return { allowed: false, reason: 'not a valid URL' };
    }
    if (!/^https?:$/.test(u.protocol)) return { allowed: false, reason: `${u.protocol} is not supported` };
    if (!this.scope.allowedHosts.includes(u.host)) return { allowed: false, reason: `${u.host} is not an approved host` };
    // Compare the decoded path too, so /%61dmin cannot slip past an exclusion of /admin.
    let decoded = u.pathname;
    try {
      decoded = decodeURIComponent(u.pathname);
    } catch {
      // Malformed escapes are compared as written.
    }
    if (this.scope.excludedPaths.some((p) => underPath(u.pathname, p) || underPath(decoded, p))) return { allowed: false, reason: `${u.pathname} is excluded` };
    if (!this.scope.allowedPaths.some((p) => underPath(decoded, p))) return { allowed: false, reason: `${u.pathname} is not an approved path` };
    return { allowed: true };
  }

  permits(mode: SecurityScope['methods'][number]): boolean {
    return this.scope.authorized && this.scope.methods.includes(mode);
  }

  assert(url: string): void {
    const { allowed, reason } = this.check(url);
    if (!allowed) throw new ScopeError(`Blocked by scope: ${reason}`);
  }
}

export interface ScopedResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** Shared across clients so that the rate limit and the request budget apply to the whole run. */
export class RequestBudget {
  sent = 0;
  private nextSlot = 0;

  async take(): Promise<void> {
    if (this.sent >= securityConfig.maxRequests) throw new Error(`The limit of ${securityConfig.maxRequests} security requests was reached.`);
    this.sent++;
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + securityConfig.minRequestIntervalMs;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }
}

/** The only HTTP client security checks may use. It never follows redirects, so it cannot be led out of scope. */
export class ScopedClient {
  private readonly cache = new Map<string, Promise<ScopedResponse>>();

  constructor(
    private readonly request: APIRequestContext,
    private readonly scope: ScopeValidator,
    private readonly budget: RequestBudget,
  ) {}

  async get(url: string, headers: Record<string, string> = {}): Promise<ScopedResponse> {
    this.scope.assert(url);
    await this.budget.take();
    const r = await this.request.get(url, { headers, maxRedirects: 0, timeout: securityConfig.requestTimeoutMs, failOnStatusCode: false });
    const type = r.headers()['content-type'] ?? '';
    const textual = !type || /text|json|xml|javascript|html/i.test(type);
    const body = textual ? (await r.text().catch(() => '')).slice(0, 1_000_000) : '';
    await r.dispose();
    return { url, status: r.status(), headers: r.headers(), body };
  }

  /** For checks that only read an ordinary response and can share it. */
  cached(url: string): Promise<ScopedResponse> {
    let hit = this.cache.get(url);
    if (!hit) {
      hit = this.get(url);
      hit.catch(() => this.cache.delete(url));
      this.cache.set(url, hit);
    }
    return hit;
  }
}
