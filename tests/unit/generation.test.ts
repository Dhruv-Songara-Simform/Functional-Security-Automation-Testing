import { describe, expect, it } from 'vitest';
import { buildSiteModel } from '../../src/generation/page-model';
import { pageObjectSource } from '../../src/generation/page-object-generator';
import { generateTestCases, mergeSupplementalCases } from '../../src/generation/test-case-generator';
import { validValue } from '../../src/generation/test-data-generator';
import { actionSource, specSource } from '../../src/generation/test-spec-generator';
import { field, form, inventory, page } from './sample-inventory';

const contact = page({ id: 'contact', name: 'Contact', url: 'https://shop.test/contact', forms: [form({ fields: [field({ name: 'email', type: 'email', required: true }), field({ name: 'qty', type: 'number', min: '1', max: '5' })] })] });
const closed = { allowFormSubmission: false };

describe('test case generation', () => {
  it('derives validation cases from field constraints and blocks submission', () => {
    const inv = inventory([contact]);
    const cases = generateTestCases(inv, buildSiteModel(inv), closed);
    const text = cases.map((c) => c.scenario).join('\n');
    expect(text).toContain('rejects empty required fields');
    expect(text).toContain('rejects 0 in "qty"');
    expect(text).toContain('rejects 6 in "qty"');
    expect(cases.find((c) => c.feature === 'Form submission')).toMatchObject({ automationStatus: 'blocked', actions: [] });
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });
  it('allows submission only with approval, and never for payment forms', () => {
    const pay = page({ name: 'Pay', url: 'https://shop.test/pay', forms: [form({ kind: 'payment', fields: [field({ name: 'card' })] })] });
    const inv = inventory([contact, pay]);
    const status = generateTestCases(inv, buildSiteModel(inv), { allowFormSubmission: true }).filter((c) => c.feature === 'Form submission').map((c) => c.automationStatus);
    expect(status).toEqual(['automated', 'blocked']);
  });
  it('blocks login tests without an account', () => {
    const login = page({ name: 'Login', url: 'https://shop.test/login', forms: [form({ kind: 'login', fields: [field({ name: 'user' }), field({ name: 'pw', type: 'password' })] })] });
    const inv = inventory([login], { auth: { detected: true, loginWall: false, loginUrl: login.url, status: 'skipped' } });
    const valid = generateTestCases(inv, buildSiteModel(inv), closed).find((c) => c.scenario === 'Sign in with a valid test account');
    expect(valid?.automationStatus).toBe('blocked');
  });
  it('gives no value when a pattern cannot be satisfied', () => {
    expect(validValue(field({ name: 'code', pattern: 'ZX-[0-9]{9}Q' }))).toBeUndefined();
    expect(validValue(field({ name: 'zip', pattern: '[0-9]{5}' }))).toBe('10001');
  });
});

describe('supplemental cases', () => {
  const inv = inventory([contact]);
  const site = buildSiteModel(inv);
  const extra = (actions: unknown[]) => [{ page: 'Contact', feature: 'F', scenario: 'S', type: 'functional', priority: 'P2', steps: ['x'], expectedResult: 'y', actions }];
  it('refuses unknown operations, elements and foreign addresses', () => {
    for (const a of [{ op: 'evaluate', code: '1' }, { op: 'click', element: 'nope' }, { op: 'click', element: 'x; process.exit()' }, { op: 'expectUrl', url: 'https://evil.test/' }]) {
      expect(() => mergeSupplementalCases([], extra([a]), inv, site, closed)).toThrow();
    }
  });
  it('blocks submission through a plain click', () => {
    const submit = site.pages[0].forms[0].submitKey!;
    expect(mergeSupplementalCases([], extra([{ op: 'click', element: submit }]), inv, site, closed)[0].automationStatus).toBe('blocked');
  });
});

describe('generated code', () => {
  const nasty = '"); process.exit(1); // */ ${x} `';
  it('keeps website text inside string literals', () => {
    expect(actionSource({ op: 'expectTitle', title: nasty }, 'p')).toBe(`await expect(page).toHaveTitle(${JSON.stringify(nasty)});`);
    const evil = page({ title: nasty, buttons: [{ name: nasty, role: 'button', inNav: false, opensDialog: false, disabled: false, locator: { strategy: 'role', key: 'button', value: nasty } }] });
    const source = pageObjectSource(buildSiteModel(inventory([evil])).pages[0], false);
    expect(source).toContain(JSON.stringify(nasty));
    // Outside string literals, the text must not have closed a comment.
    const code = source.replaceAll(JSON.stringify(nasty), '""');
    expect(code.match(/\*\//g)?.length).toBe(code.match(/\/\*\*/g)?.length);
  });
  it('separates signed-in tests', () => {
    const inv = inventory([contact]);
    const cases = generateTestCases(inv, buildSiteModel(inv), closed).filter((c) => c.automationStatus === 'automated').slice(0, 2);
    cases[1].requiresAuth = true;
    const source = specSource('Contact', 'ContactPage', 'contact.page', cases);
    expect(source).toContain('requiresAuth: true');
    expect(source).toContain('requiresAuth: false');
  });
});
