// One Chromium with CDP on loopback, shared by Playwright MCP and the sign-in.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { PORT, SESSION, account, fail } from '../../test-website/scripts/lib.mjs';

const ENDPOINT = `http://127.0.0.1:${PORT}`;
const POINTER = path.join(SESSION, 'browser.json');
const alive = () => fetch(`${ENDPOINT}/json/version`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function start(headed) {
  if (await alive()) {
    if (fs.existsSync(POINTER)) return console.log('The shared browser is already open.');
    fail(`Port ${PORT} is used by another program. Close it first.`);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-profile-'));
  const child = spawn(
    chromium.executablePath(),
    [`--remote-debugging-port=${PORT}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync', '--disable-back-forward-cache', '--password-store=basic', '--window-size=1280,900', ...(headed ? [] : ['--headless=new']), 'about:blank'],
    { detached: true, stdio: 'ignore' },
  );
  child.on('error', () => undefined);
  child.unref();
  for (let i = 0; i < 150; i++) {
    if (await alive()) {
      fs.mkdirSync(SESSION, { recursive: true });
      fs.writeFileSync(POINTER, JSON.stringify({ profile }));
      return console.log('The shared browser is open.');
    }
    await wait(200);
  }
  child.kill();
  fail('Chromium did not start. Run: npm run qa -- setup');
}

export async function stop() {
  if (!fs.existsSync(POINTER)) return console.log('No shared browser is open.');
  const { profile } = JSON.parse(fs.readFileSync(POINTER, 'utf8'));
  if (await alive()) {
    const browser = await chromium.connectOverCDP(ENDPOINT);
    await (await browser.newBrowserCDPSession()).send('Browser.close').catch(() => undefined);
    for (let i = 0; i < 50 && (await alive()); i++) await wait(100);
  }
  fs.rmSync(POINTER);
  // Only ever a profile folder that start() created.
  if (path.dirname(profile) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('qa-profile-')) {
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can hold a lock for a moment. The system cleans its temp folder.
    }
  }
  // Sign-ins do not outlive the session.
  for (const f of fs.readdirSync(SESSION)) if (/^(storage|session)-state-.*\.json$|^session-storage-.*\.json$/.test(f)) fs.rmSync(path.join(SESSION, f));
  console.log('The shared browser is closed, and saved sign-ins are deleted.');
}

/** sessionStorage is not part of storageState. Saved for the agent to inspect; keys only in the log. */
async function saveSessionStorage(page, file) {
  const data = await page.evaluate(() => JSON.stringify(sessionStorage)).catch(() => '{}');
  if (data && data !== '{}') fs.writeFileSync(file, data);
}

async function sharedContext() {
  if (!fs.existsSync(POINTER) || !(await alive())) fail('Open the browser first: npm run qa -- browser start');
  const browser = await chromium.connectOverCDP(ENDPOINT);
  return { browser, context: browser.contexts()[0] };
}

const PASSWORD = 'input[type="password"]:visible';
const CHALLENGE = 'iframe[src*="recaptcha/api2/bframe"]:visible, iframe[src*="hcaptcha.com"]:visible, iframe[src*="challenges.cloudflare.com"]:visible, .g-recaptcha:visible, .h-captcha:visible, input[autocomplete="one-time-code"]:visible, input[name*="otp" i]:visible, input[name*="mfa" i]:visible, input[name*="totp" i]:visible';

/** Types the account of .env into the login page. Its values never reach a command line, a log or the chat. */
export async function login(run, url) {
  if (!run.info.useAccount) fail('This run was created without an account. Signed-in tests are blocked.');
  const credentials = account() ?? fail('No test account is configured in .env.');
  const sameSite = (address) => URL.canParse(address) && new URL(address).origin === run.info.origin;
  if (!sameSite(url)) fail(`The login page must be on ${run.info.origin}. The password is not sent to another host.`);
  const { browser, context } = await sharedContext();
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const scope = async () => {
      const form = page.locator('form:visible').filter({ has: page.locator('input[type="password"]') }).first();
      return (await form.count()) ? form : page.locator('body');
    };
    const submit = async (area, field) => {
      const button = area.locator('button[type="submit"]:visible, input[type="submit"]:visible').or(area.getByRole('button', { name: /^(log ?in|sign ?in|log ?on|continue|next|submit)\b/i })).first();
      await ((await button.count()) && (await button.isEnabled()) ? button.click() : field.press('Enter'));
    };
    const not = ['hidden', 'password', 'checkbox', 'radio', 'submit', 'button', 'search', 'file', 'image'].map((t) => `:not([type="${t}"])`).join('');
    await page.locator(PASSWORD).first().waitFor({ timeout: 8_000 }).catch(() => undefined);
    const user = (await scope()).locator(`input${not}:visible`).first();
    await user.waitFor({ timeout: 10_000 }).catch(() => fail('No user name field was found on this page.'));
    await user.fill(credentials.username);
    const password = page.locator(PASSWORD).first();
    if (!(await password.isVisible())) {
      await submit(await scope(), user); // two-step login
      await password.waitFor({ timeout: 10_000 }).catch(() => fail('No password field appeared. A person may have to sign in, see save-login.'));
    }
    if (await page.locator(CHALLENGE).count()) fail('The login asks for a CAPTCHA or a one-time code. A person has to sign in, see save-login.');
    if (!sameSite(page.url())) fail(`The login moved to ${new URL(page.url()).origin}. The password was not entered.`);
    // Playwright quotes the typed value in its errors, so they are replaced.
    await password.fill(credentials.password).catch(() => fail('The password field did not accept input.'));
    await submit(await scope(), password);
    let gone = 0;
    const sessionFile = run.storageState.replace('storage-state-', 'session-storage-');
    for (let i = 0; i < 100; i++) {
      await wait(200);
      if (await page.locator(CHALLENGE).count().catch(() => 0)) fail('The login asks for a CAPTCHA or a one-time code. A person has to sign in, see save-login.');
      gone = (await password.isVisible().catch(() => true)) ? 0 : gone + 1;
      if (gone >= 5) {
        await context.storageState({ path: run.storageState, indexedDB: true });
        await saveSessionStorage(page, sessionFile);
        return console.log(`Signed in.${fs.existsSync(sessionFile) ? ' State in sessionStorage was saved beside the login; see the skill on how to restore it.' : ''} The browser is at ${new URL(page.url()).pathname}. Confirm it with something that only a signed-in user sees.`);
      }
    }
    fail('Sign-in failed: the login form is still shown. Do not repeat this, because the account could be locked.');
  } finally {
    await page.close().catch(() => undefined);
    await browser.close(); // disconnects only
  }
}

export async function saveLogin(run) {
  const { browser, context } = await sharedContext();
  await context.storageState({ path: run.storageState, indexedDB: true });
  const page = context.pages().find((p) => new URL(p.url()).host === new URL(run.info.url).host);
  if (page) await saveSessionStorage(page, run.storageState.replace('storage-state-', 'session-storage-'));
  await browser.close();
  console.log('The current sign-in is saved for the tests of this run.');
}
