import { describe, expect, it } from 'vitest';
import { ScopeValidator } from '../../src/security/scope-validator';
import { parameterTargets } from '../../src/security/security-checks';
import { buildScope, deniedScope, generateSecurityTestCases } from '../../src/security/security-orchestrator';
import { VulnerabilityClassifier } from '../../src/security/vulnerability-classifier';
import { parseAgentOptions } from '../../src/cli/options';
import { field, form, inventory, page } from './sample-inventory';

const request = { authorizedBy: 'T', environment: 'staging' as const, excludedPaths: ['/admin'], allowedPaths: [], additionalHosts: [], active: false, storedInput: false };
const origin = 'https://shop.test';

describe('scope', () => {
  const v = new ScopeValidator(buildScope(origin, request));
  it('allows only the approved host and paths', () => {
    expect(v.check(`${origin}/x`).allowed).toBe(true);
    for (const url of ['https://api.shop.test/', 'https://shop.test.evil.com/', 'https://shop.test:8443/', `${origin}/admin`, `${origin}/admin/users`, `${origin}/%61dmin`, 'file:///etc/passwd']) expect(v.check(url).allowed, url).toBe(false);
    expect(v.check(`${origin}/administration`).allowed).toBe(true);
  });
  it('needs separate approval for each mode', () => {
    expect([v.permits('passive'), v.permits('active'), v.permits('stored-input')]).toEqual([true, false, false]);
    expect(new ScopeValidator(deniedScope(origin, 'no')).check(origin).allowed).toBe(false);
    expect(() => buildScope(origin, { ...request, environment: 'production', active: true, storedInput: true })).toThrow();
  });
});

describe('command line approval', () => {
  it('refuses security testing without a responsible person', () => {
    expect(() => parseAgentOptions(['--security', 'active'])).toThrow(/authorized-by/);
    expect(() => parseAgentOptions(['--allow-form-submission'])).toThrow(/staging or development/);
    expect(() => parseAgentOptions(['--allow-form-submission', '--environment', 'production'])).toThrow();
    expect(parseAgentOptions(['--security', 'passive', '--authorized-by', 'T']).options.security).toBe('passive');
  });
});

describe('security test cases', () => {
  const inv = inventory([page({ links: [`${origin}/s?q=1`, `${origin}/s?q=2`, `${origin}/logout?x=1`], forms: [form({ method: 'get', kind: 'search', action: `${origin}/find`, fields: [field({ name: 'Term', param: 't' })] })] })]);
  it('finds each parameter once and skips unsafe links', () => {
    expect(parameterTargets(inv).map((t) => t.param).sort()).toEqual(['q', 't']);
  });
  it('blocks unapproved modes and keeps them visible', () => {
    const cases = generateSecurityTestCases(inv, buildScope(origin, request), false);
    expect(cases.filter((c) => c.mode === 'active' && c.status === 'pending')).toEqual([]);
    expect(cases.some((c) => c.checkId === 'sql-injection' && c.status === 'blocked')).toBe(true);
    expect(cases.filter((c) => c.checkId.startsWith('zap')).every((c) => c.status === 'blocked')).toBe(true);
  });
});

describe('finding classification', () => {
  const c = { id: 'SEC-001', category: 'c', owasp: 'o', url: origin, steps: [] };
  it('never confirms without evidence, and merges repeats', () => {
    const k = new VulnerabilityClassifier();
    const draft = { title: 'T', severity: 'High' as const, confidence: 'confirmed' as const, remediation: 'r' };
    k.add(c, draft, [], 'built-in');
    k.add({ ...c, url: `${origin}/b` }, draft, ['e'], 'built-in');
    expect(k.findings).toHaveLength(1);
    expect(k.findings[0]).toMatchObject({ confidence: 'suspected', manualVerification: 'required', urls: [origin, `${origin}/b`] });
  });
});
