import fs from 'node:fs';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import { loadEnvironment, ROOT } from '../../config/environment.config';
import { errorMessage } from '../utils/error-handler';
import type { Logger } from '../utils/logger';
import { isLocalEndpointAlive, launchLocalChromium, removeProfile, type ManagedSession } from './local-chromium';
import { connect } from './playwright-connector';

const POINTER = path.join(ROOT, '.session', 'active.json');

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

/**
 * Owns the single browser session of a run. Discovery, login, generated tests, security checks and
 * Playwright MCP all attach to `connectUrl`, so they see the same cookies and storage.
 */
export class BrowserSessionManager {
  private session?: ManagedSession;
  private browser_?: Browser;
  private context_?: BrowserContext;
  /** In-memory copy used to rebuild equivalent state if the browser dies. */
  private savedState?: StorageState;
  private shared = false;

  constructor(
    private readonly log: Logger,
    private readonly headed = loadEnvironment().AGENT_HEADED,
  ) {}

  get context(): BrowserContext {
    if (!this.context_) throw new Error('The browser session has not been started.');
    return this.context_;
  }
  get browser(): Browser {
    if (!this.browser_) throw new Error('The browser session has not been started.');
    return this.browser_;
  }
  get connectUrl(): string {
    if (!this.session) throw new Error('The browser session has not been started.');
    return this.session.connectUrl;
  }
  /** A person can only complete MFA or a CAPTCHA in a visible window. */
  get canInteractManually(): boolean {
    return this.headed;
  }

  /** Joins the session opened by `npm run session -- start` if there is one, otherwise starts a browser. */
  async start(): Promise<void> {
    this.session = await BrowserSessionManager.findActive();
    this.shared = !!this.session;
    if (!this.session) await this.launch();
    await this.attach();
  }

  private async launch(): Promise<void> {
    this.session = await launchLocalChromium({ headed: this.headed, port: loadEnvironment().AGENT_BROWSER_PORT });
  }

  private async attach(): Promise<void> {
    const { browser, context } = await connect(this.connectUrl);
    this.browser_ = browser;
    this.context_ = context;
  }

  async newPage(): Promise<Page> {
    return this.context.newPage();
  }

  /** A signed-out context inside the SAME browser, for checks that must not touch the shared login. */
  async newAnonymousContext(): Promise<BrowserContext> {
    return this.browser.newContext({ viewport: { width: 1280, height: 800 } });
  }

  async rememberState(): Promise<void> {
    this.savedState = await this.context.storageState();
  }

  async isAlive(): Promise<boolean> {
    if (!this.browser_?.isConnected()) return false;
    try {
      await Promise.race([
        this.context.cookies(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('no response')), 10_000).unref()),
      ]);
      return true;
    } catch {
      return false;
    }
  }

  /** Reconnects, or starts a replacement browser and restores cookies and local storage. */
  async ensureAlive(): Promise<'alive' | 'reconnected' | 'recreated'> {
    if (await this.isAlive()) return 'alive';
    if (this.session && (await isLocalEndpointAlive(this.session.connectUrl))) {
      await this.attach();
      return 'reconnected';
    }
    this.log.warn('The browser session was lost. Starting a replacement.');
    if (this.session) removeProfile(this.session.profileDir);
    this.shared = false;
    await this.launch();
    await this.attach();
    if (this.savedState) await this.restore(this.savedState);
    return 'recreated';
  }

  private async restore(state: StorageState): Promise<void> {
    if (state.cookies.length) await this.context.addCookies(state.cookies);
    for (const { origin, localStorage: items } of state.origins) {
      const page = await this.newPage();
      try {
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await page.evaluate((entries) => entries.forEach((e) => globalThis.localStorage.setItem(e.name, e.value)), items);
      } catch (e) {
        this.log.warn(`Could not restore local storage for ${origin}: ${errorMessage(e)}`);
      } finally {
        await page.close();
      }
    }
  }

  /** Ends the session. One opened with `npm run session -- start` keeps running for its owner. */
  async close(): Promise<void> {
    if (!this.session) return;
    if (this.shared) await this.browser_?.close().catch(() => undefined);
    else await BrowserSessionManager.terminate(this.session, this.browser_);
    this.session = undefined;
    this.browser_ = undefined;
    this.context_ = undefined;
    this.savedState = undefined;
  }

  // --- A session that stays open between commands, for stage commands and Playwright MCP ----------

  static async findActive(): Promise<ManagedSession | undefined> {
    if (!fs.existsSync(POINTER)) return undefined;
    const session = JSON.parse(fs.readFileSync(POINTER, 'utf8')) as ManagedSession;
    if (await isLocalEndpointAlive(session.connectUrl)) return session;
    fs.rmSync(POINTER, { force: true });
    return undefined;
  }

  /** Leaves this session open after close() and lets other commands and Playwright MCP find it. */
  publish(): void {
    if (!this.session) throw new Error('The browser session has not been started.');
    fs.mkdirSync(path.dirname(POINTER), { recursive: true });
    fs.writeFileSync(POINTER, JSON.stringify(this.session, null, 2), { mode: 0o600 });
    this.shared = true;
  }

  static async stopActive(): Promise<boolean> {
    const active = await BrowserSessionManager.findActive();
    if (!active) return false;
    await BrowserSessionManager.terminate(active);
    fs.rmSync(POINTER, { force: true });
    return true;
  }

  private static async terminate(session: ManagedSession, browser?: Browser): Promise<void> {
    try {
      const b = browser?.isConnected() ? browser : (await connect(session.connectUrl)).browser;
      const cdp = await b.newBrowserCDPSession();
      await cdp.send('Browser.close').catch(() => undefined); // the reply is lost when the browser exits
    } catch {
      // Already gone.
    }
    for (let i = 0; i < 50 && (await isLocalEndpointAlive(session.connectUrl)); i++) await new Promise((r) => setTimeout(r, 100));
    removeProfile(session.profileDir);
  }
}
