import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { testExecutionConfig as cfg } from './config/playwright.config';
import './config/environment.config';

/**
 * The agent sets AGENT_TESTS_DIR to the generated tests of the current run.
 * Without it, only the framework's own shared-session check is found.
 */
export default defineConfig({
  testDir: process.env.AGENT_TESTS_DIR ?? path.join(__dirname, 'tests', 'functional', 'specs'),
  outputDir: process.env.AGENT_TEST_OUTPUT_DIR ?? path.join(__dirname, 'test-results', 'manual'),
  timeout: cfg.testTimeoutMs,
  expect: { timeout: cfg.expectTimeoutMs },
  retries: cfg.retries,
  workers: cfg.workers,
  fullyParallel: false,
  reporter: process.env.AGENT_RESULT_FILE ? [['./src/execution/result-reporter.ts']] : [['list']],
  // Traces and screenshots are recorded by the agent fixtures, which know when a page is sensitive.
  use: { trace: 'off', screenshot: 'off', video: 'off' },
});
