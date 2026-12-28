/** Options for generated-test execution, consumed by the root playwright.config.ts. */
export const testExecutionConfig = {
  testTimeoutMs: 60_000,
  expectTimeoutMs: 10_000,
  actionTimeoutMs: 15_000,
  navigationTimeoutMs: 30_000,
  /** One retry. The first failure is always kept and reported, even if the retry passes. */
  retries: 1,
  /** All tests share one managed browser session, so they run one at a time. */
  workers: 1,
  viewport: { width: 1280, height: 800 },
} as const;
