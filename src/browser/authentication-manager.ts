import type { Locator, Page } from 'playwright';
import type { Credentials } from '../utils/secrets-manager';

export type LoginOutcome =
  | { status: 'success'; evidence: string }
  | { status: 'rejected'; evidence: string }
  | { status: 'challenge'; evidence: string }
  | { status: 'unknown'; evidence: string };

const LOGIN_BUTTON = /^(log ?in|sign ?in|log ?on|continue|next|submit|enter)\b/i;
const LOGOUT = /^\s*(log ?out|sign ?out|log ?off)\s*$/i;
const REJECTED =
  /(invalid|incorrect|wrong|not recogni[sz]ed|do(es)? not match|don't match|unknown (user|account)|failed|locked|denied|try again|no account)/i;

export function passwordField(page: Page): Locator {
  return page.locator('input[type="password"]:visible').first();
}

function loginScope(page: Page): Locator {
  return page.locator('form:visible').filter({ has: page.locator('input[type="password"]') }).first();
}

async function scopeOf(page: Page): Promise<Locator> {
  const form = loginScope(page);
  return (await form.count()) > 0 ? form : page.locator('body');
}

function usernameField(scope: Locator): Locator {
  const typed = ['hidden', 'password', 'checkbox', 'radio', 'submit', 'button', 'search', 'file', 'image']
    .map((t) => `:not([type="${t}"])`)
    .join('');
  return scope.locator(`input${typed}:visible`).first();
}

async function pressSubmit(scope: Locator, fallback: Locator): Promise<void> {
  const submit = scope.locator('button[type="submit"]:visible, input[type="submit"]:visible').first();
  if (await submit.count()) return submit.click();
  const named = scope.getByRole('button', { name: LOGIN_BUTTON }).first();
  if (await named.count()) return named.click();
  await fallback.press('Enter');
}

/** Detects challenges that only a person may complete. The framework never tries to solve them. */
export async function detectChallenge(page: Page): Promise<string | undefined> {
  const captcha = page.locator(
    'iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha.com"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha:visible, .h-captcha:visible, .cf-turnstile:visible',
  );
  for (const frame of await captcha.all()) if (await frame.isVisible()) return 'CAPTCHA';
  const otp = page.locator('input[autocomplete="one-time-code"]:visible, input[name*="otp" i]:visible, input[name*="mfa" i]:visible, input[name*="totp" i]:visible');
  if (await otp.count()) return 'multi-factor authentication';
  return undefined;
}

/** Fills and submits the login form on the current page, then waits for a definite outcome. */
export async function submitLogin(page: Page, credentials: Credentials, timeoutMs = 20_000): Promise<LoginOutcome> {
  let scope = await scopeOf(page);
  const user = usernameField(scope);
  await user.waitFor({ state: 'visible', timeout: 10_000 });
  await user.fill(credentials.username);

  if (!(await passwordField(page).isVisible())) {
    // Two-step login: the password is requested after the user name.
    await pressSubmit(scope, user);
    try {
      await passwordField(page).waitFor({ state: 'visible', timeout: 10_000 });
    } catch {
      const challenge = await detectChallenge(page);
      return challenge
        ? { status: 'challenge', evidence: `${challenge} requested after the user name` }
        : { status: 'unknown', evidence: 'No password field appeared after entering the user name' };
    }
    scope = await scopeOf(page);
  }
  const existingChallenge = await detectChallenge(page);
  await passwordField(page)
    .fill(credentials.password)
    .catch(() => {
      // The original message quotes the value being typed, so it must not propagate.
      throw new Error('Could not type into the password field.');
    });
  if (existingChallenge === 'CAPTCHA') return { status: 'challenge', evidence: 'CAPTCHA on the login form' };

  const before = page.url();
  await pressSubmit(scope, passwordField(page));
  return waitForOutcome(page, before, timeoutMs);
}

export async function waitForOutcome(page: Page, urlBefore: string, timeoutMs: number): Promise<LoginOutcome> {
  const deadline = Date.now() + timeoutMs;
  let goneSince = 0;
  while (Date.now() < deadline) {
    try {
      const challenge = await detectChallenge(page);
      if (challenge) return { status: 'challenge', evidence: `${challenge} requested` };
      if (await passwordField(page).isVisible()) {
        goneSince = 0;
        const message = await rejectionMessage(page);
        if (message) return { status: 'rejected', evidence: message };
      } else {
        // The form must stay gone; it also disappears briefly while the page navigates.
        goneSince ||= Date.now();
        if (Date.now() - goneSince >= 1_000) {
          const moved = page.url() !== urlBefore ? `navigated to ${new URL(page.url()).pathname}` : 'stayed on the same URL';
          return { status: 'success', evidence: `Login form is gone and the browser ${moved}` };
        }
      }
    } catch {
      goneSince = 0; // Execution context was replaced by a navigation; look again.
    }
    await page.waitForTimeout(150); // polling interval, bounded by the deadline
  }
  return { status: 'unknown', evidence: 'The login form is still shown and no error message was recognised' };
}

/** The first visible error-like message on the login page, if any. */
export async function rejectionMessage(page: Page): Promise<string | undefined> {
  const candidates = page.locator('[role="alert"]:visible, [aria-live]:visible, [class*="error" i]:visible, [id*="error" i]:visible, [class*="alert" i]:visible, [class*="flash" i]:visible, [data-test*="error" i]:visible');
  const count = Math.min(await candidates.count(), 10);
  for (let i = 0; i < count; i++) {
    const text = (await candidates.nth(i).innerText({ timeout: 1_000 }).catch(() => '')).trim();
    if (text && text.length < 300 && REJECTED.test(text)) return text.replace(/\s+/g, ' ');
  }
  return undefined;
}

/** Finds a visible logout control, opening an account or navigation menu if it is tucked away. */
export async function findLogout(page: Page): Promise<Locator | undefined> {
  const control = page
    .getByRole('link', { name: LOGOUT })
    .or(page.getByRole('button', { name: LOGOUT }))
    .or(page.getByRole('menuitem', { name: LOGOUT }))
    .or(page.locator('input[type="submit"][value*="log out" i], input[type="submit"][value*="logout" i]'))
    .filter({ visible: true })
    .first();
  if (await control.count()) return control;
  const menus = page
    .getByRole('button', { name: /menu|account|profile|user|avatar|settings/i })
    .or(page.locator('[aria-haspopup]'))
    .filter({ visible: true });
  const n = Math.min(await menus.count(), 4);
  for (let i = 0; i < n; i++) {
    try {
      await menus.nth(i).click({ timeout: 3_000 });
      await control.waitFor({ state: 'visible', timeout: 1_500 });
      return control;
    } catch {
      await page.keyboard.press('Escape');
    }
  }
  return undefined;
}

/** True when the URL shows a login form or refuses access in the given (usually signed-out) page. */
export async function requiresLogin(page: Page, url: string): Promise<{ required: boolean; evidence: string }> {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
  const status = response?.status() ?? 0;
  if (status === 401 || status === 403) return { required: true, evidence: `HTTP ${status}` };
  try {
    await passwordField(page).waitFor({ state: 'visible', timeout: 3_000 });
    return { required: true, evidence: `login form shown at ${new URL(page.url()).pathname}` };
  } catch {
    return { required: false, evidence: `HTTP ${status} without a login form at ${new URL(page.url()).pathname}` };
  }
}
