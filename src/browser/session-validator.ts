import { randomUUID } from 'node:crypto';
import type { BrowserContext } from 'playwright';
import { connect } from './playwright-connector';

export interface SessionConsistency {
  consistent: boolean;
  cookieShared: boolean;
  pageShared: boolean;
  sameBrowser: boolean;
}

/**
 * Proves that a second, independent Playwright connection lands in the same browser session:
 * a cookie and a page created through connection A must be visible through connection B.
 */
export async function verifySharedSession(contextA: BrowserContext, connectUrl: string): Promise<SessionConsistency> {
  const marker = `aata_check_${randomUUID().slice(0, 8)}`;
  await contextA.addCookies([{ name: marker, value: '1', domain: 'session-check.invalid', path: '/' }]);
  const page = await contextA.newPage();
  await page.goto(`data:text/html,<title>${marker}</title>`);
  const b = await connect(connectUrl);
  try {
    const cookieShared = (await b.context.cookies('http://session-check.invalid/')).some((c) => c.name === marker);
    const titles = await Promise.all(b.context.pages().map((p) => p.title().catch(() => '')));
    const pageShared = titles.includes(marker);
    const sameBrowser = b.browser.version() === contextA.browser()?.version();
    return { consistent: cookieShared && pageShared && sameBrowser, cookieShared, pageShared, sameBrowser };
  } finally {
    await b.browser.close(); // disconnects this connection; the managed browser keeps running
    await page.close();
    await contextA.clearCookies({ name: marker });
  }
}
