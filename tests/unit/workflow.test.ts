import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WorkflowManager, type Stage } from '../../src/agent/workflow-manager';
import { WorkflowState } from '../../src/agent/workflow-state';
import { classifyFailure } from '../../src/analysis/root-cause-classifier';
import { countResults } from '../../src/reporting/functional-reporter';
import { esc } from '../../src/reporting/templates/layout';
import { ArtifactManager } from '../../src/storage/artifact-manager';
import { createRun, loadRun, runPaths } from '../../src/storage/run-manager';
import type { StageName, TestResult } from '../../src/types';
import { BlockedError } from '../../src/utils/error-handler';
import { Logger } from '../../src/utils/logger';
import { redact, redactDeep, registerSecret } from '../../src/utils/secrets-manager';

const root = path.resolve('.tmp', `unit-${process.pid}`);
beforeAll(() => {
  process.env.AGENT_OUTPUT_ROOT = root;
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function setup() {
  const manifest = createRun('https://shop.test/');
  const artifacts = new ArtifactManager(runPaths(manifest.siteId, manifest.runId).artifacts);
  const calls: StageName[] = [];
  const stage = (name: StageName, needs: StageName[], run: () => Promise<string | void> = async () => undefined): Stage => ({ name, step: 1, label: name, needs, run: () => (calls.push(name), run()) });
  const execute = (stages: Stage[], state = new WorkflowState(manifest, artifacts)) => new WorkflowManager(state, new Logger(true)).run(stages).then(() => state);
  return { manifest, calls, stage, execute };
}

describe('runs', () => {
  it('isolates every run and can load it again', () => {
    const a = createRun('https://one.test/');
    const b = createRun('https://one.test/');
    expect([a.runId, b.runId]).toEqual(['run-001', 'run-002']);
    expect(createRun('https://two.test/').siteId).toBe('two-test');
    expect(() => loadRun('../../etc/run-001')).toThrow();
  });
  it('does not write outside the run directory', () => {
    expect(() => new ArtifactManager(root).path('..', 'x')).toThrow();
  });
});

describe('workflow', () => {
  it('blocks dependants of a failed stage, continues with others, and never reports completion', async () => {
    const { stage, execute, calls } = setup();
    const state = await execute([stage('explore-public', [], async () => { throw new Error('boom'); }), stage('inventory', ['explore-public']), stage('summary', [])]);
    expect(calls).toEqual(['explore-public', 'summary']);
    expect(state.manifest.stages).toMatchObject({ 'explore-public': { status: 'failed', detail: 'boom' }, inventory: { status: 'blocked' }, summary: { status: 'completed' } });
    expect(state.conclude(['explore-public', 'inventory', 'summary'])).toBe('failed');
  });
  it('resumes without repeating completed stages, and refreshes what depends on a repeated one', async () => {
    const { stage, execute, calls, manifest } = setup();
    let ok = false;
    const stages = () => [stage('explore-public', []), stage('authenticate', ['explore-public'], async () => { if (!ok) throw new BlockedError('no account'); }), stage('inventory', ['explore-public']), stage('explore-private', ['authenticate'])];
    const first = await execute(stages());
    expect(first.conclude(['explore-public', 'authenticate', 'inventory', 'explore-private'])).toBe('completed-with-blocked-stages');
    calls.length = 0;
    ok = true;
    await execute(stages());
    expect(calls).toEqual(['authenticate', 'explore-private']);
    expect(loadRun(`${manifest.siteId}/${manifest.runId}`).stages['explore-private']?.status).toBe('completed');
  });
});

describe('secrets', () => {
  it('removes credentials, tokens and cookies', () => {
    registerSecret('S3cr&t pass');
    const out = redact(`p=S3cr&t pass u=${encodeURIComponent('S3cr&t pass')} Cookie: sid=abc\nAuthorization: Bearer abcdefghijk ?token=xyz123`);
    for (const s of ['S3cr', 'sid=abc', 'abcdefghijk', 'xyz123']) expect(out).not.toContain(s);
    expect(redactDeep({ a: ['S3cr&t pass'] })).toEqual({ a: ['[REDACTED]'] });
  });
  it('escapes website text in reports', () => {
    expect(esc('<img onerror="x">')).toBe('&lt;img onerror=&quot;x&quot;&gt;');
  });
});

describe('results', () => {
  const result = (o: Partial<TestResult>): TestResult => ({ testCaseId: 'TC-001', title: 't', status: 'failed', flaky: false, durationMs: 1, actual: '', attempts: [], ...o });
  it('leaves blocked and skipped tests out of the pass rate', () => {
    expect(countResults([result({ status: 'passed' }), result({}), result({ status: 'blocked' }), result({ status: 'skipped' })])).toMatchObject({ total: 4, executed: 2, passRate: 50 });
  });
  it('classifies by evidence and stays honest without it', () => {
    const classify = (error: string, diagnostics?: object) =>
      classifyFailure(result({ attempts: [{ status: 'failed', durationMs: 1, error, diagnostics: diagnostics && { url: 'https://shop.test/', title: '', pageErrors: [], consoleErrors: [], failedRequests: [], errorResponses: [], loginFormVisible: false, visibleText: '', ...diagnostics } }] }), undefined, 'https://shop.test').verdict;
    expect(classify('x', { errorResponses: [{ url: 'https://shop.test/api', status: 500, type: 'xhr' }] })).toMatchObject({ category: 'application-defect', basis: 'supported' });
    expect(classify('x', { errorResponses: [{ url: 'https://cdn.other/api', status: 500, type: 'xhr' }] }).category).not.toBe('application-defect');
    expect(classify('net::ERR_NAME_NOT_RESOLVED').category).toBe('network-issue');
    expect(classify('waiting for locator')).toMatchObject({ category: 'locator-failure', basis: 'hypothesis' });
    expect(classify('something odd').category).toBe('unclassified');
  });
});
