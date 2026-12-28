import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { findLogout, passwordField, requiresLogin, submitLogin } from '../../../src/browser/authentication-manager';
import { settle } from '../../../src/discovery/website-explorer';
import { normalizeUrl } from '../../../src/utils/url-validator';
import type { Recorder } from '../fixtures/agent-fixtures';

export async function urlIs(page: Page, expected: string): Promise<void> {
  await expect(page, `should be at ${expected}`).toHaveURL((u) => normalizeUrl(u.toString()) === expected);
}

export async function noPageErrors(page: Page, recorder: Recorder): Promise<void> {
  await settle(page);
  expect(recorder.pageErrors, 'uncaught JavaScript errors').toEqual([]);
}

export async function noBrokenImages(page: Page): Promise<void> {
  await settle(page);
  const broken = await page.evaluate(() =>
    [...document.images].filter((i) => i.currentSrc && i.complete && i.naturalWidth === 0 && !/\.svg(\?|$)|^data:image\/svg/i.test(i.currentSrc)).map((i) => i.currentSrc),
  );
  expect(broken, 'images that failed to load').toEqual([]);
}

export async function noHorizontalOverflow(page: Page): Promise<void> {
  await settle(page);
  const size = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, screen: document.documentElement.clientWidth }));
  expect(size.content, `content width in a ${size.screen}px wide window`).toBeLessThanOrEqual(size.screen + 1);
}

export async function accessible(page: Page): Promise<void> {
  await settle(page);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const serious = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.help} - ${v.nodes.length} element(s), e.g. ${v.nodes[0]?.target.join(' ')}`);
  expect(serious, 'serious accessibility violations').toEqual([]);
}

export async function linksHealthy(page: Page, urls: string[]): Promise<void> {
  const broken: string[] = [];
  for (const url of urls) {
    try {
      const response = await page.request.get(url, { timeout: 15_000 });
      // 401, 403 and 429 mean the link works but this visitor may not see it.
      if (response.status() >= 400 && ![401, 403, 405, 429].includes(response.status())) broken.push(`${response.status()} ${url}`);
    } catch (e) {
      broken.push(`${(e as Error).message.split('\n')[0]} ${url}`);
    }
  }
  expect(broken, 'broken internal links').toEqual([]);
}

export async function notFound(page: Page, url: string): Promise<void> {
  const response = await page.goto(url);
  const status = response?.status() ?? 0;
  if (status === 404 || status === 410) return;
  await expect(page.locator('body'), `HTTP ${status} was returned, so the page must at least say it was not found`).toContainText(/not found|404|doesn.t exist|does not exist|can.t find|cannot find|no longer available/i);
}

export async function apiJsonOnLoad(page: Page, open: () => Promise<unknown>, path: string): Promise<void> {
  const [response] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === path), open()]);
  expect(response.status(), `status of ${path}`).toBeLessThan(400);
  if (response.status() !== 304) await expect(response.json(), `${path} returns JSON`).resolves.toBeDefined();
}

export async function downloadable(page: Page, url: string): Promise<void> {
  const response = await page.request.get(url);
  expect(response.status(), `status of ${url}`).toBe(200);
  expect((await response.body()).length, 'file size').toBeGreaterThan(0);
}

export async function validity(field: Locator, state: 'valid' | 'valueMissing' | 'typeMismatch' | 'rangeUnderflow' | 'rangeOverflow'): Promise<void> {
  await expect
    .poll(() => field.evaluate((el, s) => (el as HTMLInputElement).validity[s], state), { message: `validity.${state}` })
    .toBe(true);
}

export async function valueLength(field: Locator, max: number): Promise<void> {
  expect((await field.inputValue()).length, 'characters kept by the field').toBe(max);
}

export async function fileCanBeChosen(field: Locator, name: string): Promise<void> {
  await field.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('automated test file') });
  expect(await field.evaluate((el) => (el as HTMLInputElement).files?.[0]?.name)).toBe(name);
}

export async function search(page: Page, field: Locator, term: string): Promise<void> {
  await field.fill(term);
  await field.press('Enter');
  await settle(page);
}

export async function searchHandled(page: Page, recorder: Recorder, term: string): Promise<void> {
  const serverErrors = recorder.errorResponses.filter((r) => r.status >= 500);
  expect(serverErrors, 'server errors while searching').toEqual([]);
  expect(recorder.pageErrors, 'script errors while searching').toEqual([]);
  await expect
    .poll(
      async () => {
        const inUrl = decodeURIComponent(page.url().replaceAll('+', ' ')).toLowerCase().includes(term.toLowerCase());
        return inUrl || (await page.locator('body').innerText()).toLowerCase().includes(term.toLowerCase());
      },
      { message: `the results page mentions "${term}" in its address or text` },
    )
    .toBe(true);
}

export async function submitAccepted(page: Page, recorder: Recorder, submit: Locator): Promise<void> {
  await submit.click();
  await settle(page);
  expect(recorder.errorResponses.filter((r) => ['document', 'xhr', 'fetch'].includes(r.type)), 'error responses after submitting').toEqual([]);
  await expect(page.locator('input:invalid, select:invalid, textarea:invalid').filter({ visible: true }), 'fields the browser refused').toHaveCount(0);
}

export async function dialogIsOpen(page: Page): Promise<void> {
  await expect(page.locator('dialog[open], [role="dialog"], [role="alertdialog"], .modal.show').filter({ visible: true }).first()).toBeVisible();
}

export async function contentChanges(page: Page, trigger: Locator): Promise<void> {
  const text = () => page.locator('body').innerText();
  const before = await text();
  await trigger.click();
  await expect.poll(text, { message: 'page content after moving to the next page' }).not.toBe(before);
}

export async function tableShows(page: Page, headers: string[]): Promise<void> {
  const table = page.locator('table').filter({ has: page.locator('th', { hasText: headers[0] }), visible: true }).first();
  await expect(table).toBeVisible();
  for (const header of headers) await expect(table.locator('th').filter({ hasText: header }).first()).toBeVisible();
  expect(await table.locator('tbody tr').count(), 'table rows').toBeGreaterThan(0);
}

export async function login(page: Page, as: 'test-account' | 'unknown-user' | 'empty', expected: 'success' | 'rejected'): Promise<void> {
  if (as === 'empty') {
    await passwordField(page).focus();
    await page.keyboard.press('Enter');
    await settle(page);
    await expect(passwordField(page), 'login form after an empty submission').toBeVisible();
    return;
  }
  const { AGENT_TEST_USERNAME: username, AGENT_TEST_PASSWORD: password } = process.env;
  if (as === 'test-account' && (!username || !password)) throw new Error('BLOCKED: no test account was provided.');
  const credentials = as === 'test-account' ? { username: username!, password: password! } : { username: 'aata.unknown.user@example.com', password: 'Not-A-Real-Passw0rd!' };
  const outcome = await submitLogin(page, credentials);
  if (outcome.status === 'challenge') throw new Error(`BLOCKED: the site asked for ${outcome.evidence}.`);
  if (expected === 'success') {
    expect(outcome.status, outcome.evidence).toBe('success');
  } else {
    expect(outcome.status, `a made-up user must not get in (${outcome.evidence})`).not.toBe('success');
    await expect(passwordField(page)).toBeVisible();
  }
}

export async function signedIn(page: Page): Promise<void> {
  await settle(page);
  await expect(passwordField(page), 'login form must not reappear').toBeHidden();
}

export async function loginRequired(page: Page, url: string): Promise<void> {
  const { required, evidence } = await requiresLogin(page, url);
  expect(required, `${url} for a signed-out visitor: ${evidence}`).toBe(true);
}

export async function logoutEndsAccess(page: Page, privateUrl: string): Promise<void> {
  const logout = await findLogout(page);
  if (!logout) throw new Error('No logout control is visible after signing in.');
  await logout.click();
  await settle(page);
  await loginRequired(page, privateUrl);
}
