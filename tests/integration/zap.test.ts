import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ScopeValidator } from '../../src/security/scope-validator';
import { buildScope } from '../../src/security/security-orchestrator';
import { ZapAdapter } from '../../src/security/zap-adapter';
import { startDemoSite, type DemoSite } from '../demo-site/server';

const { ZAP_TEST_URL, ZAP_TEST_KEY } = process.env;

/** Runs only when ZAP_TEST_URL points to a running ZAP, because ZAP is an optional, separate program. */
describe.skipIf(!ZAP_TEST_URL)('OWASP ZAP adapter with a real ZAP', () => {
  const zap = new ZapAdapter(ZAP_TEST_URL ?? 'http://127.0.0.1', ZAP_TEST_KEY);
  let site: DemoSite;
  let scope: ScopeValidator;
  beforeAll(async () => {
    site = await startDemoSite();
    scope = new ScopeValidator(buildScope(new URL(site.url).origin, { authorizedBy: 'Integration test', environment: 'development', excludedPaths: ['/reports'], allowedPaths: [], additionalHosts: [], active: true, storedInput: false }));
  });
  afterAll(() => site.close());

  it('refuses a wrong key', async () => {
    await expect(new ZapAdapter(ZAP_TEST_URL!, 'wrong-key').version()).rejects.toThrow();
  });

  it('finds the planted weaknesses inside the scope', async () => {
    const name = `aata-test-${Date.now()}`;
    const contextId = await zap.createContext(name, scope);
    try {
      const target = `${site.url}search?q=test`;
      await zap.passiveScan([site.url, target], scope);
      await expect(zap.passiveScan([`${site.url}reports`], scope)).rejects.toThrow(/scope/);
      await zap.activeScan([target], contextId, scope, name);
      const alerts = await zap.alerts(new URL(site.url).origin, scope);
      expect(alerts.map((a) => a.pluginId)).toEqual(expect.arrayContaining(['10038', '40012']));
      expect(alerts.every((a) => a.url.startsWith(site.url))).toBe(true);
      expect(site.writes).toEqual([]);
    } finally {
      await zap.removeContext(name);
    }
  });
});
