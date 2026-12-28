import type { SecurityResults, SecurityTestCase } from '../types';
import { errorMessage } from '../utils/error-handler';
import { RequestBudget, ScopedClient, ScopeError, type ScopeValidator } from '../security/scope-validator';
import { CHECKS, parameterTargets, type CheckContext } from '../security/security-checks';
import { VulnerabilityClassifier } from '../security/vulnerability-classifier';
import type { ZapAdapter } from '../security/zap-adapter';

export interface SecurityExecution extends Omit<CheckContext, 'client' | 'anonymous'> {
  scope: ScopeValidator;
  zap?: ZapAdapter;
  onProgress: (c: SecurityTestCase) => void;
}

/** Runs the approved cases one at a time. An exception becomes an "error" result, never a pass. */
export async function executeSecurityTests(cases: SecurityTestCase[], opts: SecurityExecution): Promise<SecurityResults> {
  const started = Date.now();
  const budget = new RequestBudget();
  const classifier = new VulnerabilityClassifier();
  const signedOut = await opts.session.newAnonymousContext();
  const ctx: CheckContext = {
    ...opts,
    client: new ScopedClient(opts.session.context.request, opts.scope, budget),
    anonymous: new ScopedClient(signedOut.request, opts.scope, budget),
  };
  const tools = ['Built-in checks (Playwright, Node TLS)'];
  const done: SecurityTestCase[] = [];
  try {
    for (const c of cases) {
      let result = c;
      if (c.status === 'pending') {
        try {
          if (c.checkId.startsWith('zap-')) result = await runZap(c, ctx, opts.zap!, classifier, tools);
          else {
            const outcome = await CHECKS.find((k) => k.id === c.checkId)!.run(c, ctx);
            result = { ...c, status: outcome.status, detail: outcome.detail, evidence: outcome.evidence ?? [] };
            if (outcome.finding) classifier.add(c, outcome.finding, outcome.evidence ?? [], 'built-in');
          }
        } catch (e) {
          result = { ...c, status: e instanceof ScopeError ? 'blocked' : 'error', detail: errorMessage(e).split('\n')[0] };
        }
      }
      done.push(result);
      opts.onProgress(result);
    }
  } finally {
    await signedOut.close();
  }
  return { startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, requestsSent: budget.sent, tools, cases: done, findings: classifier.findings };
}

async function runZap(c: SecurityTestCase, ctx: CheckContext, zap: ZapAdapter, classifier: VulnerabilityClassifier, tools: string[]): Promise<SecurityTestCase> {
  const version = `OWASP ZAP ${await zap.version()}`;
  if (!tools.includes(version)) tools.push(version);
  const active = c.checkId === 'zap-active';
  const name = `aata-${Date.now()}`;
  const inScope = (u: string) => ctx.scope.check(u).allowed;
  // ZAP connects by itself and has no session, so it only receives public pages.
  const urls = (active ? parameterTargets(ctx.inventory).map((t) => t.url) : ctx.inventory.pages.filter((p) => p.access === 'public').map((p) => p.url)).filter(inScope);
  if (!urls.length) return { ...c, status: 'not-applicable', detail: 'No suitable public address was discovered' };
  const contextId = await zap.createContext(name, ctx.scope);
  try {
    await zap.passiveScan(urls, ctx.scope);
    if (active) await zap.activeScan(urls, contextId, ctx.scope, name);
    const rules = new Set(['40012', '40018', '20019']);
    const alerts = (await zap.alerts(ctx.inventory.origin, ctx.scope)).filter((a) => rules.has(a.pluginId.split('-')[0]) === active);
    for (const a of alerts) {
      const evidence = [`${a.name} at ${a.url}${a.param ? ` (parameter "${a.param}")` : ''}, ZAP confidence ${a.confidence}`];
      // A scanner alert is an indicator, so it is always reported as suspected.
      classifier.add({ ...c, category: 'OWASP ZAP' }, { title: a.name, severity: a.risk, confidence: 'suspected', cwe: Number(a.cweid) > 0 ? `CWE-${a.cweid}` : undefined, remediation: a.solution || a.description, urls: [a.url], reproduction: [`Open ${a.url}`, `Review ZAP rule ${a.pluginId}`] }, evidence, 'zap');
    }
    const relevant = alerts.filter((a) => a.risk !== 'Informational');
    const names = [...new Set(relevant.map((a) => `${a.name} (${a.risk})`))];
    return { ...c, status: relevant.length ? 'failed' : 'passed', detail: `${relevant.length} alert(s) of Low risk or higher on ${urls.length} address(es)`, evidence: names };
  } finally {
    await zap.removeContext(name);
  }
}
