import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FailureFinding, FunctionalResults, Inventory, RunManifest, TestCase } from '../../src/types';
import { DEMO_USER, startDemoSite, type DemoSite } from '../demo-site/server';
import { ROOT, run } from './helpers';

/** The whole functional workflow through the real command, with the URL typed into the prompt. */
describe('npm run agent, functional phases', () => {
  const out = path.join(ROOT, '.tmp', `functional-${process.pid}`);
  let site: DemoSite;
  let result: { code: number; output: string };
  let dir: string;
  const json = <T>(rel: string) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8')) as T;

  beforeAll(async () => {
    site = await startDemoSite();
    // First line answers the URL prompt; "n" declines the security authorization.
    result = await run('src/cli/agent-cli.ts', [], { AGENT_OUTPUT_ROOT: out, AGENT_BROWSER_PORT: '9441', AGENT_TEST_USERNAME: DEMO_USER.username, AGENT_TEST_PASSWORD: DEMO_USER.password }, `${site.url}\nn\n`);
    dir = path.join(out, 'artifacts', `127-0-0-1-${new URL(site.url).port}`, 'run-001');
  }, 400_000);
  afterAll(async () => {
    await site.close();
    fs.rmSync(out, { recursive: true, force: true });
  });

  it('finishes, and reports the declined security phase as blocked', () => {
    expect(result.output).toContain('some stages were blocked');
    expect(json<RunManifest>('manifest.json')).toMatchObject({ finalStatus: 'completed-with-blocked-stages', stages: { 'functional-report': { status: 'completed' }, 'security-scope': { status: 'blocked' } } });
  });
  it('discovers public and private pages without changing anything', () => {
    const inv = json<Inventory>('discovery/website-inventory.json');
    const names = (access: string) => inv.pages.filter((p) => p.access === access).map((p) => new URL(p.url).pathname);
    expect(names('public')).toEqual(expect.arrayContaining(['/', '/login', '/products', '/about', '/contact', '/reports', '/app/help']));
    expect(names('private').sort()).toEqual(['/account', '/feedback', '/orders']);
    expect(inv.pages[0].modalTriggers).toHaveLength(1);
    expect(inv.inaccessible.map((p) => new URL(p.url).pathname)).toContain('/missing-page');
    expect(site.writes).toEqual([]);
  });
  it('fails exactly the tests that cover the planted defects', () => {
    const { results } = json<FunctionalResults>('test-results/functional-results.json');
    expect(results.filter((r) => r.status === 'failed').map((r) => r.title).sort()).toEqual([
      'About page has no broken images',
      'About page runs without uncaught JavaScript errors',
      'Internal links first seen on the Home page are not broken',
      'Reports page fits a 390 px wide phone screen',
    ]);
    expect(results.filter((r) => r.status === 'passed').length).toBeGreaterThan(80);
    expect(json<FailureFinding[]>('analysis/failure-analysis.json').every((f) => f.category === 'application-defect' && f.basis === 'supported')).toBe(true);
  });
  it('links every automated case to a script and a result', () => {
    const cases = json<TestCase[]>('test-cases/functional-test-cases.json');
    const ids = new Set(json<FunctionalResults>('test-results/functional-results.json').results.map((r) => r.testCaseId));
    for (const c of cases) {
      expect(ids.has(c.id)).toBe(true);
      if (c.automationStatus === 'automated') expect(fs.readFileSync(path.join(dir, c.specFile!), 'utf8')).toContain(`${c.id} | `);
    }
  });
  it('writes an offline report with evidence, and no credential anywhere', () => {
    const report = path.join(dir.replace(`${path.sep}artifacts${path.sep}`, `${path.sep}reports${path.sep}functional${path.sep}`), 'index.html');
    const html = fs.readFileSync(report, 'utf8');
    expect(html).not.toMatch(/<(script|link|img)[^>]+(src|href)="https?:/);
    for (const [, file] of html.matchAll(/(?:src|href)="(evidence\/[^"]+)"/g)) expect(fs.existsSync(path.join(path.dirname(report), file))).toBe(true);
    const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.(json|md|html|ts|log)$/.test(f.name));
    for (const f of files) expect(fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').includes(DEMO_USER.password), f.name).toBe(false);
    expect(result.output).not.toContain(DEMO_USER.password);
  });
});
