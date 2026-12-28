import { chromium, type Browser, type BrowserContext } from 'playwright';
import { retry } from '../utils/error-handler';

/**
 * The only place that attaches Playwright to a browser. It always joins an existing browser
 * over CDP and never launches one, so no component can end up in an unrelated session.
 */
export async function connect(connectUrl: string): Promise<{ browser: Browser; context: BrowserContext }> {
  const browser = await retry(() => chromium.connectOverCDP(connectUrl, { timeout: 30_000 }), { attempts: 3, delayMs: 1_000 });
  // The default context is the one Playwright MCP works in too, so sharing it is what shares the login.
  const context = browser.contexts()[0];
  if (!context) throw new Error('The managed browser exposes no default context.');
  return { browser, context };
}
