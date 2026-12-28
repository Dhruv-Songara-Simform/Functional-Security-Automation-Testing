import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { submitLogin } from '../../src/browser/authentication-manager';
import { BrowserSessionManager } from '../../src/browser/browser-session-manager';
import { isLocalEndpointAlive, launchLocalChromium } from '../../src/browser/local-chromium';
import { connect } from '../../src/browser/playwright-connector';
import { verifySharedSession } from '../../src/browser/session-validator';
import { Logger } from '../../src/utils/logger';
import { DEMO_USER, startDemoSite, type DemoSite } from '../demo-site/server';
import { ROOT } from './helpers';

process.env.AGENT_BROWSER_PORT = '9431';

describe('shared browser session', () => {
  let site: DemoSite;
  const manager = new BrowserSessionManager(new Logger(true), false);
  beforeAll(async () => {
    site = await startDemoSite();
    await manager.start();
  });
  afterAll(async () => {
    await manager.close();
    await site.close();
  });

  it('is seen identically by a second connection', async () => {
    expect((await verifySharedSession(manager.context, manager.connectUrl)).consistent).toBe(true);
  });

  it('is shared with a separate Playwright Test process', async () => {
    await manager.context.addCookies([{ name: 'aata_marker', value: '1', domain: 'session-check.invalid', path: '/' }]);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/@playwright/test/cli.js'), 'test', '--reporter=line'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, AGENT_CDP_ENDPOINT: manager.connectUrl, AGENT_SESSION_MARKER: 'aata_marker', AGENT_SESSION_AUTHENTICATED: 'false' } });
    expect(r.stdout + r.stderr).toContain('1 passed');
  });

  it('keeps a login for other connections, and restores it after the browser died', async () => {
    const page = await manager.newPage();
    await page.goto(`${site.url}login`);
    expect((await submitLogin(page, { username: 'nobody', password: 'wrong-pass' })).status).toBe('rejected');
    expect((await submitLogin(page, DEMO_USER)).status).toBe('success');
    await manager.rememberState();
    const other = await connect(manager.connectUrl);
    const second = await other.context.newPage();
    await second.goto(`${site.url}account`);
    expect(await second.locator('h1').innerText()).toBe('My account');
    const cdp = await other.browser.newBrowserCDPSession();
    await cdp.send('Browser.close').catch(() => undefined);
    // The process needs a moment to exit after it accepted the command.
    await expect.poll(async () => manager.browser.isConnected() || (await isLocalEndpointAlive(manager.connectUrl)), { timeout: 15_000 }).toBe(false);

    expect(await manager.ensureAlive()).toBe('recreated');
    const restored = await manager.newPage();
    await restored.goto(`${site.url}account`);
    expect(await restored.locator('h1').innerText()).toBe('My account');
  });

  it('uses another port when the preferred one is taken', async () => {
    const extra = await launchLocalChromium({ headed: false, port: Number(new URL(manager.connectUrl).port) });
    expect(extra.connectUrl).not.toBe(manager.connectUrl);
    const { browser } = await connect(extra.connectUrl);
    await (await browser.newBrowserCDPSession()).send('Browser.close').catch(() => undefined);
  });
});
