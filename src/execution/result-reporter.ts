import fs from 'node:fs';
import type { FullConfig, Reporter, Suite, TestCase as PwTest, TestResult as PwResult } from '@playwright/test/reporter';
import type { AttemptResult, Diagnostics, TestResult } from '../types';
import { redactDeep, registerSecret } from '../utils/secrets-manager';

const ANSI = /\u001b\[[0-9;]*m/g;
export const PROGRESS_PREFIX = '@@AATA ';

/** Writes agent-format results and emits one progress line per finished test. */
export default class ResultReporter implements Reporter {
  private suite?: Suite;
  private readonly globalErrors: string[] = [];

  constructor() {
    registerSecret(process.env.AGENT_TEST_PASSWORD);
    registerSecret(process.env.AGENT_CDP_ENDPOINT);
  }

  onBegin(_config: FullConfig, suite: Suite): void {
    this.suite = suite;
  }

  onError(error: { message?: string }): void {
    this.globalErrors.push((error.message ?? 'unknown error').replace(ANSI, ''));
  }

  onTestEnd(test: PwTest, result: PwResult): void {
    const final = result.status === 'passed' || result.status === 'skipped' || result.retry >= test.retries;
    if (final) process.stdout.write(`${PROGRESS_PREFIX}${JSON.stringify({ title: test.title, status: toResult(test).status })}\n`);
  }

  onEnd(): void {
    const results = (this.suite?.allTests() ?? []).map(toResult);
    fs.writeFileSync(process.env.AGENT_RESULT_FILE!, JSON.stringify(redactDeep({ results, globalErrors: this.globalErrors })));
  }

  printsToStdio(): boolean {
    return true;
  }
}

function attempt(r: PwResult): AttemptResult {
  const attachment = (name: string) => r.attachments.find((a) => a.name === name);
  const diagnostics = attachment('diagnostics')?.body;
  return {
    status: r.status,
    durationMs: r.duration,
    error: r.errors.map((e) => (e.message ?? e.value ?? '').replace(ANSI, '')).join('\n\n') || undefined,
    screenshot: attachment('screenshot')?.path,
    trace: attachment('trace')?.path,
    diagnostics: diagnostics ? (JSON.parse(diagnostics.toString('utf8')) as Diagnostics) : undefined,
  };
}

export function toResult(test: PwTest): TestResult {
  const attempts = test.results.map(attempt);
  const [testCaseId, ...title] = test.title.split(' | ');
  const last = attempts.at(-1);
  const blocked = last?.error?.match(/BLOCKED: ([^\n]+)/)?.[1];
  const passed = last?.status === 'passed';
  const status = !last || last.status === 'skipped' ? 'skipped' : passed ? 'passed' : blocked ? 'blocked' : 'failed';
  return {
    testCaseId,
    title: title.join(' | '),
    status,
    flaky: passed && attempts.some((a) => a.status !== 'passed'),
    durationMs: attempts.reduce((n, a) => n + a.durationMs, 0),
    actual: passed ? 'All assertions passed' : (blocked ?? firstLines(last?.error) ?? (last ? last.status : 'The test did not run')),
    attempts,
  };
}

function firstLines(error: string | undefined): string | undefined {
  return error
    ?.split('\n')
    .filter((l) => l.trim() && !/^\s+at /.test(l))
    .slice(0, 8)
    .join('\n');
}
