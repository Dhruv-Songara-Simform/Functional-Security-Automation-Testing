import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../config/environment.config';
import type { BrowserSessionManager } from '../browser/browser-session-manager';
import type { ArtifactManager } from '../storage/artifact-manager';
import type { FunctionalResults, TestCase, TestResult } from '../types';
import type { Credentials } from '../utils/secrets-manager';
import { redact } from '../utils/secrets-manager';
import { PROGRESS_PREFIX } from './result-reporter';

const PLAYWRIGHT_CLI = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
const TSC_CLI = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

function runNode(args: string[], env: NodeJS.ProcessEnv, onLine?: (line: string) => void): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...env, NODE_USE_SYSTEM_CA: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let buffer = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      output += d;
      buffer += d;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      if (onLine) lines.forEach(onLine);
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => (output += d));
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? 1, output: redact(output) }));
  });
}

/** Compiles generated code and asks Playwright to load it, so broken scripts never reach execution. */
export async function validateGeneratedCode(artifacts: ArtifactManager, cases: TestCase[]): Promise<{ specs: number; tests: number }> {
  const automated = cases.filter((c) => c.automationStatus === 'automated');
  const env: NodeJS.ProcessEnv = { ...process.env, AGENT_TESTS_DIR: artifacts.path('tests', 'specs') };
  delete env.AGENT_RESULT_FILE;
  const [types, list] = await Promise.all([
    runNode([TSC_CLI, '--noEmit', '-p', artifacts.path('tests', 'tsconfig.json')], process.env),
    runNode([PLAYWRIGHT_CLI, 'test', '--list', '--reporter=list'], env),
  ]);
  if (types.code !== 0) throw new Error(`Generated TypeScript does not compile:\n${types.output.slice(0, 3_000)}`);
  if (list.code !== 0) throw new Error(`Playwright cannot load the generated specs:\n${list.output.slice(0, 3_000)}`);
  const missing = automated.filter((c) => !list.output.includes(`${c.id} | `));
  if (missing.length) throw new Error(`Generated specs are missing for: ${missing.map((c) => c.id).join(', ')}`);
  return { specs: new Set(automated.map((c) => c.specFile)).size, tests: automated.length };
}

export interface ExecuteOptions {
  session: BrowserSessionManager;
  signedIn: boolean;
  credentials?: Credentials;
  onProgress: (title: string, status: TestResult['status']) => void;
}

/** Runs the generated specs with Playwright Test inside the managed browser session. */
export async function executeFunctionalTests(artifacts: ArtifactManager, cases: TestCase[], opts: ExecuteOptions): Promise<FunctionalResults> {
  const startedAt = new Date();
  const resultFile = artifacts.path('test-results', 'raw.json');
  fs.mkdirSync(path.dirname(resultFile), { recursive: true });
  // Credentials and the CDP endpoint travel in the child's environment only: never in arguments or files.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AGENT_TESTS_DIR: artifacts.path('tests', 'specs'),
    AGENT_TEST_OUTPUT_DIR: artifacts.path('evidence', 'functional'),
    AGENT_RESULT_FILE: resultFile,
    AGENT_CDP_ENDPOINT: opts.session.connectUrl,
    AGENT_SESSION_AUTHENTICATED: String(opts.signedIn),
    AGENT_TEST_USERNAME: opts.credentials?.username ?? '',
    AGENT_TEST_PASSWORD: opts.credentials?.password ?? '',
  };
  let executed: TestResult[] = [];
  if (cases.some((c) => c.automationStatus === 'automated')) {
    const { output } = await runNode([PLAYWRIGHT_CLI, 'test'], env, (line) => {
      if (!line.startsWith(PROGRESS_PREFIX)) return;
      const { title, status } = JSON.parse(line.slice(PROGRESS_PREFIX.length)) as { title: string; status: TestResult['status'] };
      opts.onProgress(title, status);
    });
    // A failing test also gives a non-zero exit code; only a missing result file means the run itself broke.
    if (!fs.existsSync(resultFile)) throw new Error(`Playwright Test did not produce results:\n${output.slice(-3_000)}`);
    const raw = JSON.parse(fs.readFileSync(resultFile, 'utf8')) as { results: TestResult[]; globalErrors: string[] };
    fs.rmSync(resultFile);
    if (!raw.results.length) throw new Error(`Playwright Test ran no tests: ${raw.globalErrors.join('; ') || output.slice(-1_000)}`);
    executed = raw.results;
  }
  const relative = (p?: string) => p && path.relative(artifacts.dir, p).split(path.sep).join('/');
  const byId = new Map(executed.map((r) => [r.testCaseId, r]));
  const results = cases.map((c): TestResult => {
    const r = byId.get(c.id);
    if (r) return { ...r, attempts: r.attempts.map((a) => ({ ...a, screenshot: relative(a.screenshot), trace: relative(a.trace) })) };
    const blocked = c.automationStatus === 'blocked';
    return { testCaseId: c.id, title: c.scenario, status: blocked ? 'blocked' : 'skipped', flaky: false, durationMs: 0, actual: c.blockedReason ?? 'The test did not run', attempts: [] };
  });
  return {
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    browser: `Chromium ${opts.session.browser.version()}`,
    results,
  };
}
