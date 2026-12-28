import type { Inventory, SecurityScope, SecurityTestCase } from '../types';
import { CHECKS } from './security-checks';
import { ScopeValidator } from './scope-validator';

export interface ScopeRequest {
  authorizedBy: string;
  environment: SecurityScope['environment'];
  excludedPaths: string[];
  allowedPaths: string[];
  additionalHosts: string[];
  active: boolean;
  storedInput: boolean;
}

/** Only the entered host is in scope. Everything else has to be named by the tester. */
export function buildScope(origin: string, r: ScopeRequest): SecurityScope {
  if (r.storedInput && !['staging', 'development'].includes(r.environment)) throw new Error('Stored-input checks save data, so they need a staging or development environment.');
  return {
    authorized: true,
    authorizedBy: r.authorizedBy,
    authorizedAt: new Date().toISOString(),
    environment: r.environment,
    allowedHosts: [...new Set([new URL(origin).host, ...r.additionalHosts])],
    allowedPaths: r.allowedPaths.length ? r.allowedPaths : ['/'],
    excludedPaths: r.excludedPaths,
    methods: ['passive', ...(r.active ? (['active'] as const) : []), ...(r.active && r.storedInput ? (['stored-input'] as const) : [])],
  };
}

export const deniedScope = (origin: string, reason: string): SecurityScope => ({ authorized: false, reason, environment: 'unknown', allowedHosts: [new URL(origin).host], allowedPaths: [], excludedPaths: [], methods: [] });

/** Expands every check into concrete cases for this website. Unapproved or irrelevant ones stay visible. */
export function generateSecurityTestCases(inv: Inventory, scope: SecurityScope, zapConfigured: boolean): SecurityTestCase[] {
  const validator = new ScopeValidator(scope);
  const cases: SecurityTestCase[] = [];
  const add = (c: Omit<SecurityTestCase, 'id' | 'evidence'>) => cases.push({ id: `SEC-${String(cases.length + 1).padStart(3, '0')}`, evidence: [], ...c });
  for (const check of CHECKS) {
    const common = { checkId: check.id, category: check.category, owasp: check.owasp, mode: check.mode, preconditions: check.preconditions ?? [], steps: check.steps, expectedSecureBehaviour: check.expected, risk: check.risk, severity: check.severity };
    const plan = check.plan(inv);
    if (typeof plan === 'string') {
      add({ ...common, title: check.title, url: inv.baseUrl, testData: '', params: {}, status: 'not-applicable', detail: plan });
      continue;
    }
    for (const t of plan) {
      const allowed = validator.check(t.url);
      const blockedBy = !validator.permits(check.mode) ? `${check.mode} checks were not approved` : !allowed.allowed ? `Out of scope: ${allowed.reason}` : undefined;
      add({ ...common, title: check.title + (t.title ?? ''), url: t.url, testData: t.testData ?? '', params: t.params ?? {}, status: blockedBy ? 'blocked' : 'pending', ...(blockedBy && { detail: blockedBy }) });
    }
  }
  for (const mode of ['passive', 'active'] as const) {
    const blockedBy = !zapConfigured ? 'ZAP is not configured (set ZAP_API_URL)' : !validator.permits(mode) ? `${mode} checks were not approved` : undefined;
    add({
      checkId: `zap-${mode}`, category: 'OWASP ZAP', owasp: 'Several', title: mode === 'passive' ? 'ZAP passive analysis of discovered pages' : 'ZAP active scan with three injection rules', url: inv.baseUrl, mode,
      preconditions: ['A running ZAP with its API enabled'], testData: '', params: {}, severity: 'High',
      steps: mode === 'passive' ? ['Load each approved public page through ZAP', 'Read the alerts'] : ['Scan addresses that take parameters with rules 40012, 40018 and 20019', 'Read the alerts'],
      expectedSecureBehaviour: 'No alert of Low risk or higher', risk: 'Known weakness patterns', status: blockedBy ? 'blocked' : 'pending', ...(blockedBy && { detail: blockedBy }),
    });
  }
  return cases;
}

export function securityCasesMarkdown(cases: SecurityTestCase[], target: string): string {
  const cell = (s: string) => s.replaceAll('|', '\\|').replace(/\s+/g, ' ');
  const out = [`# Security test cases: ${target}`, '', '| ID | Category | Check | URL | Mode | Severity | Status |', '|---|---|---|---|---|---|---|', ...cases.map((c) => `| ${c.id} | ${cell(c.category)} | ${cell(c.title)} | ${cell(c.url)} | ${c.mode} | ${c.severity} | ${c.status} |`)];
  for (const c of cases) {
    out.push('', `## ${c.id}: ${c.title}`, '', `- Security category: ${c.category} (${c.owasp})`, `- Affected URL: ${c.url}`, `- Preconditions: ${c.preconditions.join('; ') || 'none'}`, `- Test data: ${c.testData ? `\`${c.testData}\`` : 'none'}`, '- Steps:', ...c.steps.map((s, i) => `  ${i + 1}. ${s}`), `- Expected secure behaviour: ${c.expectedSecureBehaviour}`, `- Risk: ${c.risk}`, `- Severity: ${c.severity}`, `- Execution status: ${c.status}${c.detail ? ` (${c.detail})` : ''}`, `- Evidence: ${c.evidence.join('; ') || 'none'}`);
  }
  return out.join('\n') + '\n';
}
