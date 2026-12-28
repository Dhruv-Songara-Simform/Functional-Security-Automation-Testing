import { test as base, type Browser, type Page } from '@playwright/test';
import { passwordField } from '../../../src/browser/authentication-manager';
import { connect } from '../../../src/browser/playwright-connector';
import type { Diagnostics } from '../../../src/types';
import { errorMessage } from '../../../src/utils/error-handler';
import { testExecutionConfig as cfg } from '../../../config/playwright.config';

export { expect } from '@playwright/test';

/** Collects browser-side evidence for the whole life of a test page. */
export class Recorder {
  readonly pageErrors: string[] = [];
  readonly consoleErrors: string[] = [];
  readonly failedRequests: { url: string; error: string }[] = [];
  readonly errorResponses: { url: string; status: number; type: string }[] = [];

  constructor(page: Page) {
    page.on('pageerror', (e) => this.pageErrors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && this.consoleErrors.push(m.text()));
    page.on('requestfailed', (r) => {
      const error = r.failure()?.errorText ?? 'failed';
      if (error !== 'net::ERR_ABORTED') this.failedRequests.push({ url: r.url(), error });
    });
    page.on('response', (r) => r.status() >= 400 && this.errorResponses.push({ url: r.url(), status: r.status(), type: r.request().resourceType() }));
  }

  async diagnostics(page: Page): Promise<Diagnostics> {
    const safe = async <T>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
    return {
      url: page.url(),
      title: await safe(page.title(), ''),
      pageErrors: this.pageErrors.slice(0, 20),
      consoleErrors: this.consoleErrors.slice(0, 20),
      failedRequests: this.failedRequests.slice(0, 20),
      errorResponses: this.errorResponses.slice(0, 20),
      loginFormVisible: await safe(passwordField(page).isVisible(), false),
      visibleText: (await safe(page.locator('body').innerText({ timeout: 2_000 }), '')).slice(0, 1_500),
    };
  }
}

interface AgentOptions {
  /** Use the shared, signed-in browser context. */
  requiresAuth: boolean;
  /** The test types real credentials: never record a trace. */
  usesCredentials: boolean;
  recorder: Recorder;
}

/**
 * Replaces Playwright's own browser, context and page with the managed session, so generated
 * tests run in the browser that discovery and login already used.
 */
export const test = base.extend<AgentOptions, { browser: Browser }>({
  requiresAuth: [false, { option: true }],
  usesCredentials: [false, { option: true }],

  browser: [
    async ({}, use) => {
      const endpoint = process.env.AGENT_CDP_ENDPOINT;
      if (!endpoint) throw new Error('BLOCKED: no managed browser session. Run tests through the agent.');
      const connection = await connect(endpoint).catch((e: unknown) => {
        throw new Error(`BLOCKED: could not join the managed browser session (${errorMessage(e).split('\n')[0]})`);
      });
      await use(connection.browser);
      await connection.browser.close(); // disconnects only; the session belongs to the agent
    },
    { scope: 'worker' },
  ],

  context: async ({ browser, requiresAuth, usesCredentials }, use) => {
    const signedIn = process.env.AGENT_SESSION_AUTHENTICATED === 'true';
    if (requiresAuth && !signedIn) throw new Error('BLOCKED: the shared session is not signed in.');
    const shared = requiresAuth || (!signedIn && !usesCredentials);
    if (shared) {
      await use(browser.contexts()[0]);
    } else {
      // Public and login tests must see the site signed out, without disturbing the shared login.
      const context = await browser.newContext({ viewport: cfg.viewport });
      await use(context);
      await context.close();
    }
  },

  page: async ({ context, requiresAuth, usesCredentials }, use, testInfo) => {
    const page = await context.newPage();
    page.setDefaultTimeout(cfg.actionTimeoutMs);
    page.setDefaultNavigationTimeout(cfg.navigationTimeoutMs);
    await page.setViewportSize(cfg.viewport);
    const recorder = new Recorder(page);
    recorders.set(page, recorder);
    const trace = !usesCredentials && (!requiresAuth || process.env.AGENT_TRACE_AUTHENTICATED === 'true');
    if (trace) await context.tracing.start({ screenshots: true, snapshots: true });

    await use(page);

    const failed = testInfo.status !== testInfo.expectedStatus;
    if (failed) {
      const shot = testInfo.outputPath('failure.png');
      await page
        .screenshot({ path: shot, mask: [page.locator('input[type="password"]')], timeout: 10_000 })
        .then(() => testInfo.attach('screenshot', { path: shot, contentType: 'image/png' }))
        .catch(() => undefined);
      await testInfo.attach('diagnostics', { body: JSON.stringify(await recorder.diagnostics(page)), contentType: 'application/json' });
    }
    if (trace) {
      const file = testInfo.outputPath('trace.zip');
      await context.tracing.stop(failed ? { path: file } : {});
      if (failed) await testInfo.attach('trace', { path: file, contentType: 'application/zip' });
    }
    await page.close();
  },

  recorder: async ({ page }, use) => {
    await use(recorders.get(page)!);
  },
});

const recorders = new WeakMap<Page, Recorder>();
