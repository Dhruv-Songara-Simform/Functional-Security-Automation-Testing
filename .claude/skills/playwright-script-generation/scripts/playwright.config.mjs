// Used by "npm run qa -- test". Specs named *.auth.spec.ts start signed in.
import fs from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const { QA_DIR, QA_URL, QA_STATE, QA_OUT } = process.env;
const desktop = devices['Desktop Chrome'];
const shared = { ...desktop, baseURL: QA_URL, screenshot: 'only-on-failure', actionTimeout: 10_000, navigationTimeout: 45_000 };

export default defineConfig({
  testDir: `${QA_DIR}/tests/specs`,
  outputDir: `${QA_OUT}/evidence`,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: 1,
  workers: 2,
  forbidOnly: true,
  reporter: [['list'], ['json', { outputFile: `${QA_OUT}/playwright.json` }]],
  projects: [
    { name: 'public', testIgnore: '**/*.auth.spec.ts', use: { ...shared, trace: 'retain-on-failure' } },
    // One worker, because signed-in tests share one account. No traces, because they contain the session.
    ...(fs.existsSync(QA_STATE) ? [{ name: 'signed-in', testMatch: '**/*.auth.spec.ts', workers: 1, use: { ...shared, storageState: QA_STATE, trace: 'off' } }] : []),
  ],
});
