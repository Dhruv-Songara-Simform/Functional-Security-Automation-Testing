import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SecurityResults } from '../../src/types';
import { DEMO_USER, startDemoSite, type DemoSite } from '../demo-site/server';
import { ROOT, run } from './helpers';

/** Security phases through the stage command, against the deliberately weak demo shop. */
describe('security stages', () => {
  const out = path.join(ROOT, '.tmp', `security-${process.pid}`);
  let site: DemoSite;
  let ref: string;
  const env = { AGENT_OUTPUT_ROOT: out, AGENT_BROWSER_PORT: '9451', AGENT_TEST_USERNAME: DEMO_USER.username, AGENT_TEST_PASSWORD: DEMO_USER.password };
  const stage = (...args: string[]) => run('src/cli/stage-cli.ts', args, env);
  const results = () => JSON.parse(fs.readFileSync(path.join(out, 'artifacts', ref, 'security', 'results.json'), 'utf8')) as SecurityResults;

  beforeAll(async () => {
    site = await startDemoSite();
    ref = (await stage('create', '--url', site.url)).output.trim();
    const explored = await stage('explore-public', 'authenticate', 'explore-private', 'inventory', '--run', ref);
    expect(explored.code, explored.output).toBe(0);
  }, 200_000);
  afterAll(async () => {
    await site.close();
    fs.rmSync(out, { recursive: true, force: true });
  });

  it('refuses to run without authorization', async () => {
    const r = await stage('security-scope', 'security-test-cases', 'security-execute', '--run', ref);
    expect(r.code).toBe(1);
    expect(r.output).toContain('security-scope: blocked');
    expect(fs.existsSync(path.join(out, 'artifacts', ref, 'security', 'results.json'))).toBe(false);
  });

  it('finds the planted weaknesses, and submits only what was approved', async () => {
    const r = await stage('security-scope', 'security-test-cases', 'security-execute', 'security-report', '--run', ref, '--security', 'active', '--authorized-by', 'Integration test', '--environment', 'development', '--exclude-path', '/reports', '--stored-input');
    expect(r.code, r.output).toBe(0);
    const { findings, cases } = results();
    const found = findings.map((f) => `${f.title} [${f.confidence}]`).join('\n');
    for (const expected of ['HTML injection through "q" [confirmed]', 'Possible SQL injection through "q" [suspected]', 'Open redirect through "url" [confirmed]', 'Content-Security-Policy header is missing or ineffective [confirmed]', 'Session stays valid after logout [confirmed]', 'Stored HTML injection through "Feedback" [confirmed]']) expect(found).toContain(expected);
    expect(cases.filter((c) => c.status === 'error')).toEqual([]);
    expect(cases.filter((c) => c.checkId === 'anonymous-access').every((c) => c.status === 'passed')).toBe(true);
    expect(new Set(site.writes.map((w) => w.split('?')[0]))).toEqual(new Set(['/contact', '/feedback']));
    // No guessing of passwords: every failed login would be a brute-force indicator.
    expect(site.logins.filter((l) => !l.ok)).toEqual([]);
  });
});
