import { securityConfig } from '../../config/security.config';
import type { Severity } from '../types';
import type { ScopeValidator } from './scope-validator';

export interface ZapAlert {
  pluginId: string;
  name: string;
  risk: Severity;
  confidence: string;
  url: string;
  param: string;
  cweid: string;
  solution: string;
  description: string;
}

type Params = Record<string, string | number>;

/** Client for the official OWASP ZAP JSON API (https://www.zaproxy.org/docs/api/). ZAP must already be running. */
export class ZapAdapter {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string | undefined,
  ) {}

  private async call<T>(path: string, params: Params = {}): Promise<T> {
    const url = new URL(`/JSON/${path}/`, this.baseUrl);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const response = await fetch(url, { headers: this.apiKey ? { 'X-ZAP-API-Key': this.apiKey } : {}, signal: AbortSignal.timeout(60_000) });
    const text = await response.text();
    if (!response.ok) throw new Error(`ZAP ${path} failed: HTTP ${response.status} ${text.slice(0, 200)}`);
    return JSON.parse(text) as T;
  }

  async version(): Promise<string> {
    return (await this.call<{ version: string }>('core/view/version')).version;
  }

  /** Mirrors the approved scope into a ZAP context. Returns its id and name. */
  async createContext(name: string, scope: ScopeValidator): Promise<string> {
    const { contextId } = await this.call<{ contextId: string }>('context/action/newContext', { contextName: name });
    const quote = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const host of scope.scope.allowedHosts) {
      for (const p of scope.scope.allowedPaths) await this.call('context/action/includeInContext', { contextName: name, regex: `https?://${quote(host)}${quote(p.replace(/\/$/, ''))}(?:[/?#].*)?` });
      for (const p of scope.scope.excludedPaths) await this.call('context/action/excludeFromContext', { contextName: name, regex: `https?://${quote(host)}${quote(p.replace(/\/$/, ''))}(?:[/?#].*)?` });
    }
    return contextId;
  }

  async removeContext(name: string): Promise<void> {
    await this.call('context/action/removeContext', { contextName: name });
  }

  /** Loads each approved page once through ZAP, without following redirects, and waits for passive analysis. */
  async passiveScan(urls: string[], scope: ScopeValidator): Promise<void> {
    for (const url of urls) {
      scope.assert(url);
      await this.call('core/action/accessUrl', { url, followRedirects: 'false' });
      await new Promise((r) => setTimeout(r, securityConfig.minRequestIntervalMs));
    }
    const deadline = Date.now() + 120_000;
    while (Number((await this.call<{ recordsToScan: string }>('pscan/view/recordsToScan')).recordsToScan) > 0) {
      if (Date.now() > deadline) throw new Error('ZAP passive analysis did not finish in 2 minutes.');
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  /** Scans only the given URLs, with three injection rules, one thread and a delay between requests. */
  async activeScan(urls: string[], contextId: string, scope: ScopeValidator, policy: string): Promise<void> {
    const { zap } = securityConfig;
    await this.call('ascan/action/addScanPolicy', { scanPolicyName: policy, attackStrength: 'LOW' });
    try {
      await this.call('ascan/action/disableAllScanners', { scanPolicyName: policy });
      await this.call('ascan/action/enableScanners', { ids: zap.activeRuleIds.join(','), scanPolicyName: policy });
      await this.call('ascan/action/setOptionThreadPerHost', { Integer: zap.threadsPerHost });
      await this.call('ascan/action/setOptionDelayInMs', { Integer: zap.delayMs });
      const deadline = Date.now() + zap.maxScanMinutes * 60_000;
      for (const url of urls.slice(0, zap.maxTargets)) {
        scope.assert(url);
        const { scan } = await this.call<{ scan: string }>('ascan/action/scan', { url, recurse: 'false', contextId, scanPolicyName: policy });
        while (Number((await this.call<{ status: string }>('ascan/view/status', { scanId: scan })).status) < 100) {
          if (Date.now() > deadline) {
            await this.call('ascan/action/stop', { scanId: scan });
            throw new Error(`ZAP active scan stopped at the ${zap.maxScanMinutes}-minute limit.`);
          }
          await new Promise((r) => setTimeout(r, 1_000));
        }
      }
    } finally {
      await this.call('ascan/action/removeScanPolicy', { scanPolicyName: policy }).catch(() => undefined);
    }
  }

  async alerts(origin: string, scope: ScopeValidator): Promise<ZapAlert[]> {
    const out: ZapAlert[] = [];
    const size = 500;
    for (let start = 0; ; start += size) {
      const { alerts } = await this.call<{ alerts: Record<string, string>[] }>('alert/view/alerts', { baseurl: origin, start, count: size });
      for (const a of alerts) {
        if (!scope.check(a.url).allowed || a.confidence === 'False Positive') continue;
        out.push({ pluginId: a.pluginId, name: a.alert ?? a.name, risk: a.risk as Severity, confidence: a.confidence, url: a.url, param: a.param, cweid: a.cweid, solution: a.solution, description: a.description });
      }
      if (alerts.length < size) return out;
    }
  }
}
