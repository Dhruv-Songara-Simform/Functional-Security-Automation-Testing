import { z } from 'zod';
import { agentConfig } from '../../config/agent.config';
import type { Inventory, PageInfo, TestAction, TestCase } from '../types';
import { isUnsafeLink, normalizeUrl } from '../utils/url-validator';
import { memberKey, type FormModel, type PageModel, type SiteModel } from './page-model';
import { outOfRange, validValue } from './test-data-generator';

const cfg = agentConfig.generation;

type Draft = Pick<TestCase, 'feature' | 'scenario' | 'type' | 'priority' | 'expectedResult' | 'actions'> &
  Partial<Pick<TestCase, 'preconditions' | 'testData' | 'blockedReason' | 'requiresAuth' | 'usesCredentials'>> & { steps: string[] };

export interface GeneratorOptions {
  /** The tester confirmed that forms may be submitted with test data (non-production only). */
  allowFormSubmission: boolean;
}

/** Derives test cases from what was actually observed on each page. Nothing is generated for absent features. */
export function generateTestCases(inv: Inventory, site: SiteModel, opts: GeneratorOptions): TestCase[] {
  const cases: TestCase[] = [];
  const keys = new Set<string>();
  const add = (page: PageInfo, d: Draft) => {
    const key = JSON.stringify([page.name, d.scenario]);
    if (keys.has(key)) return;
    keys.add(key);
    const requiresAuth = d.requiresAuth ?? page.access === 'private';
    const preconditions = [...(requiresAuth ? ['Signed in with the approved test account'] : []), ...(d.preconditions ?? [])];
    cases.push({
      id: `TC-${String(cases.length + 1).padStart(3, '0')}`,
      module: moduleOf(page),
      page: page.name,
      pageUrl: page.url,
      feature: d.feature,
      scenario: d.scenario,
      type: d.type,
      priority: d.priority,
      preconditions: preconditions.length ? preconditions : ['None'],
      testData: d.testData ?? {},
      steps: d.steps,
      expectedResult: d.expectedResult,
      requiresAuth,
      usesCredentials: d.usesCredentials ?? false,
      automationStatus: d.blockedReason ? 'blocked' : 'automated',
      ...(d.blockedReason && { blockedReason: d.blockedReason }),
      actions: d.blockedReason ? [] : d.actions,
    });
  };

  // Pages known to render despite HTTP 404 would be reported as broken links.
  const checkedLinks = new Set(inv.pages.filter((p) => p.status === 404).map((p) => p.url));
  for (const model of site.pages) {
    pageCases(model, checkedLinks, (d) => add(model.page, d));
    for (const form of model.forms) formCases(model, form, opts, (d) => add(model.page, d));
    componentCases(model, (d) => add(model.page, d));
  }
  navigationCases(inv, site, add);
  authCases(inv, add);
  siteCases(inv, add);
  return cases;
}

function moduleOf(page: PageInfo): string {
  const first = new URL(page.url).pathname.split('/').filter(Boolean)[0]?.replace(/\.\w+$/, '');
  return first ? first.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Home';
}

function pageCases(model: PageModel, checkedLinks: Set<string>, add: (d: Draft) => void): void {
  const p = model.page;
  const heading = memberKey(model, p.headingLocator);
  add({
    feature: 'Page load',
    scenario: `${p.name} page loads with its expected content`,
    type: 'smoke',
    priority: 'P1',
    steps: [`Open ${p.url}`, 'Check the HTTP status, page title and main heading'],
    expectedResult: `The page responds without an error${p.title ? `, has the title "${p.title}"` : ''}${heading ? ` and shows "${p.heading}"` : ''}`,
    actions: [
      { op: 'open' },
      ...(p.title ? [{ op: 'expectTitle', title: p.title } as const] : []),
      ...(heading ? [{ op: 'expectVisible', element: heading } as const] : []),
    ],
  });
  add({
    feature: 'Script errors',
    scenario: `${p.name} page runs without uncaught JavaScript errors`,
    type: 'functional',
    priority: 'P2',
    steps: [`Open ${p.url}`, 'Listen for uncaught exceptions while the page loads'],
    expectedResult: 'No uncaught JavaScript exception is thrown',
    actions: [{ op: 'open' }, { op: 'expectNoPageErrors' }],
  });
  if (p.imageCount > 0) {
    add({
      feature: 'Images',
      scenario: `${p.name} page has no broken images`,
      type: 'functional',
      priority: 'P3',
      steps: [`Open ${p.url}`, 'Inspect every image that finished loading'],
      expectedResult: 'Every loaded image has image content',
      actions: [{ op: 'open' }, { op: 'expectNoBrokenImages' }],
    });
  }
  add({
    feature: 'Responsive layout',
    scenario: `${p.name} page fits a 390 px wide phone screen`,
    type: 'responsive',
    priority: 'P3',
    testData: { viewport: '390 x 844' },
    steps: ['Set the viewport to 390 x 844', `Open ${p.url}`, 'Compare the content width with the screen width'],
    expectedResult: 'The page does not scroll sideways',
    actions: [{ op: 'setViewport', width: 390, height: 844 }, { op: 'open' }, { op: 'expectNoHorizontalOverflow' }],
  });
  add({
    feature: 'Accessibility',
    scenario: `${p.name} page has no serious automated accessibility violations`,
    type: 'accessibility',
    priority: 'P3',
    steps: [`Open ${p.url}`, 'Run axe-core with the WCAG 2.1 A and AA rules'],
    expectedResult: 'axe-core reports no violation with serious or critical impact',
    actions: [{ op: 'open' }, { op: 'expectAccessible' }],
  });
  const links = p.links.filter((l) => !isUnsafeLink(l) && !checkedLinks.has(l)).slice(0, cfg.maxLinksPerBrokenLinkTest);
  if (links.length) {
    links.forEach((l) => checkedLinks.add(l));
    add({
      feature: 'Links',
      scenario: `Internal links first seen on the ${p.name} page are not broken`,
      type: 'navigation',
      priority: 'P2',
      testData: { links: String(links.length) },
      steps: [`Request each of the ${links.length} internal links`],
      expectedResult: 'No link returns a "not found" or server error status',
      actions: [{ op: 'expectLinksHealthy', urls: links }],
    });
  }
  const paths = new Set(p.apiCalls.filter((c) => c.method === 'GET' && c.status < 400 && /json/i.test(c.contentType)).map((c) => new URL(c.url).pathname));
  for (const path of [...paths].slice(0, cfg.maxApiTests)) {
    add({
      feature: 'API',
      scenario: `${p.name} page receives valid JSON from ${path}`,
      type: 'api',
      priority: 'P2',
      testData: { endpoint: path },
      steps: [`Open ${p.url}`, `Wait for the page's own request to ${path}`],
      expectedResult: 'The endpoint answers with a success status and well-formed JSON',
      actions: [{ op: 'openAndExpectApi', path }],
    });
  }
}

function formCases(model: PageModel, form: FormModel, opts: GeneratorOptions, add: (d: Draft) => void): void {
  const { info } = form;
  if (info.kind === 'login') return; // covered by authCases
  const label = `${info.name.replace(/\s*form$/i, '')} form`;
  const page = model.page.name;
  const open: TestAction = { op: 'open' };

  if (info.kind === 'search') {
    const field = form.fields.find((f) => !['checkbox', 'radio', 'select-one'].includes(f.info.type));
    if (!field) return;
    const known = model.page.words.find((w) => w.length >= 5);
    const search = (term: string, scenario: string, type: 'positive' | 'negative', expected: string) =>
      add({
        feature: 'Search',
        scenario,
        type,
        priority: 'P2',
        testData: { term },
        steps: [`Open ${model.page.url}`, `Search for "${term}"`],
        expectedResult: expected,
        actions: [open, { op: 'search', element: field.key, value: term }, { op: 'expectSearchHandled', term }],
      });
    if (known) search(known, `${page} search accepts a term that appears on the site`, 'positive', 'The site responds without an error and reflects the searched term');
    search('zzqxnomatch', `${page} search handles a term with no matches`, 'negative', 'The site responds without an error and reflects the searched term');
    return;
  }

  const visible = form.fields.filter((f) => f.info.visible);
  if (!info.noValidate) {
    const required = visible.filter((f) => f.info.required && !['checkbox', 'radio'].includes(f.info.type) && f.info.tag !== 'select');
    if (required.length) {
      add({
        feature: 'Form validation',
        scenario: `${label} on ${page} rejects empty required fields`,
        type: 'negative',
        priority: 'P2',
        testData: { fields: required.map((f) => f.info.name).join(', ') },
        steps: [`Open ${model.page.url}`, 'Clear the required fields', 'Read the validation state of each field'],
        expectedResult: 'The browser marks each required field as missing, which prevents submission',
        actions: [
          open,
          ...required.flatMap((f): TestAction[] => [
            { op: 'fill', element: f.key, value: '' },
            { op: 'expectValidity', element: f.key, state: 'valueMissing' },
          ]),
        ],
      });
    }
    for (const f of visible.filter((x) => x.info.type === 'email')) {
      add({
        feature: 'Form validation',
        scenario: `${label} on ${page} rejects a malformed address in "${f.info.name}"`,
        type: 'negative',
        priority: 'P2',
        testData: { [f.info.name]: 'not-an-email' },
        steps: [`Open ${model.page.url}`, `Enter "not-an-email" in "${f.info.name}"`],
        expectedResult: 'The field is marked invalid because of its format',
        actions: [open, { op: 'fill', element: f.key, value: 'not-an-email' }, { op: 'expectValidity', element: f.key, state: 'typeMismatch' }],
      });
    }
    for (const f of visible) {
      for (const { value, state } of outOfRange(f.info)) {
        add({
          feature: 'Form validation',
          scenario: `${label} on ${page} rejects ${value} in "${f.info.name}"`,
          type: 'boundary',
          priority: 'P2',
          testData: { [f.info.name]: value, min: f.info.min ?? '-', max: f.info.max ?? '-' },
          steps: [`Open ${model.page.url}`, `Enter ${value} in "${f.info.name}"`],
          expectedResult: 'The field is marked as out of range',
          actions: [open, { op: 'fill', element: f.key, value }, { op: 'expectValidity', element: f.key, state }],
        });
      }
    }
  }
  for (const f of visible.filter((x) => x.info.maxLength && x.info.maxLength <= cfg.maxBoundaryLength && ['text', 'search', 'tel', 'textarea'].includes(x.info.type))) {
    const max = f.info.maxLength!;
    add({
      feature: 'Form validation',
      scenario: `"${f.info.name}" on ${page} stops at ${max} characters`,
      type: 'boundary',
      priority: 'P3',
      testData: { typedLength: String(max + 1) },
      steps: [`Open ${model.page.url}`, `Type ${max + 1} characters in "${f.info.name}"`],
      expectedResult: `Only ${max} characters are kept`,
      actions: [open, { op: 'type', element: f.key, value: 'a'.repeat(max + 1) }, { op: 'expectMaxLength', element: f.key, max }],
    });
  }
  for (const f of visible.filter((x) => x.info.type === 'file')) {
    const ext = f.info.accept?.split(',').map((a) => a.trim()).find((a) => /^\.\w+$/.test(a)) ?? '.txt';
    add({
      feature: 'File upload',
      scenario: `"${f.info.name}" on ${page} accepts a file selection`,
      type: 'positive',
      priority: 'P2',
      testData: { file: `sample${ext}` },
      steps: [`Open ${model.page.url}`, `Choose a small ${ext} file (it is not sent)`],
      expectedResult: 'The chosen file is attached to the field',
      actions: [open, { op: 'upload', element: f.key, fileName: `sample${ext}` }],
    });
  }

  const values = visible.map((f) => [f, validValue(f.info)] as const);
  const missing = values.filter(([f, v]) => v === undefined && f.info.required);
  const data = Object.fromEntries(values.filter(([, v]) => v !== undefined).map(([f, v]) => [f.param, v!]));
  if (Object.keys(data).length && !missing.length) {
    const checkable = values.filter(([f, v]) => v !== undefined && !['checkbox', 'radio'].includes(f.info.type));
    if (checkable.length) {
      add({
        feature: 'Form validation',
        scenario: `${label} on ${page} accepts valid values`,
        type: 'positive',
        priority: 'P2',
        testData: data,
        steps: [`Open ${model.page.url}`, 'Fill in every field with valid test data (the form is not submitted)'],
        expectedResult: 'No field is marked invalid',
        actions: [open, { op: 'fillForm', form: form.key, data }, ...checkable.map(([f]): TestAction => ({ op: 'expectValidity', element: f.key, state: 'valid' }))],
      });
    }
  }
  const submittable = form.submitKey && !missing.length && Object.keys(data).length > 0;
  const blockedReason =
    info.kind === 'payment' ? 'Payment forms are never submitted automatically'
    : info.kind === 'registration' || info.kind === 'password-reset' ? 'Creating accounts or sending reset e-mails needs a person to run it'
    : !opts.allowFormSubmission ? 'Submitting would send real data. Rerun with --allow-form-submission on a test environment'
    : !submittable ? 'No valid data or submit button could be determined for this form'
    : undefined;
  add({
    feature: 'Form submission',
    scenario: `${label} on ${page} can be submitted with valid data`,
    type: 'e2e',
    priority: 'P1',
    preconditions: ['Approval to submit test data to this environment'],
    testData: data,
    steps: [`Open ${model.page.url}`, 'Fill in valid test data', 'Submit the form'],
    expectedResult: 'The submission is accepted without a server error',
    blockedReason,
    actions: submittable ? [open, { op: 'fillForm', form: form.key, data }, { op: 'expectSubmitAccepted', element: form.submitKey! }] : [],
  });
}

function componentCases(model: PageModel, add: (d: Draft) => void): void {
  const p = model.page;
  for (const s of p.selects) {
    const element = memberKey(model, s.locator);
    const option = s.options.at(-1);
    if (!element || !option) continue;
    add({
      feature: s.purpose === 'sort' ? 'Sorting' : 'Filtering',
      scenario: `"${s.name || s.purpose}" on ${p.name} can be changed to "${option.label}"`,
      type: 'functional',
      priority: 'P2',
      testData: { option: option.label },
      steps: [`Open ${p.url}`, `Choose "${option.label}"`],
      expectedResult: 'The option stays selected and the page does not raise an error',
      actions: [{ op: 'open' }, { op: 'select', element, value: option.value }, { op: 'expectValue', element, value: option.value }, { op: 'expectNoPageErrors' }],
    });
  }
  const next = memberKey(model, p.pagination);
  if (next) {
    add({
      feature: 'Pagination',
      scenario: `Next page on ${p.name} shows different content`,
      type: 'functional',
      priority: 'P2',
      steps: [`Open ${p.url}`, 'Go to the next page'],
      expectedResult: 'The listed content changes',
      actions: [{ op: 'open' }, { op: 'clickAndExpectNewContent', element: next }],
    });
  }
  for (const m of p.modalTriggers) {
    const element = memberKey(model, m.locator);
    if (!element) continue;
    add({
      feature: 'Dialog',
      scenario: `"${m.name}" on ${p.name} opens a dialog`,
      type: 'functional',
      priority: 'P2',
      steps: [`Open ${p.url}`, `Click "${m.name}"`],
      expectedResult: 'A dialog becomes visible',
      actions: [{ op: 'open' }, { op: 'click', element }, { op: 'expectDialog' }],
    });
  }
  const table = p.tables.find((t) => t.rows > 0 && t.headers.length > 0);
  if (table) {
    add({
      feature: 'Data table',
      scenario: `Table on ${p.name} shows its columns and data`,
      type: 'functional',
      priority: 'P2',
      testData: { columns: table.headers.join(', ') },
      steps: [`Open ${p.url}`, 'Read the table'],
      expectedResult: 'The expected columns and at least one row are shown',
      actions: [{ op: 'open' }, { op: 'expectTable', headers: table.headers }],
    });
  }
  for (const url of p.downloads.slice(0, 3)) {
    add({
      feature: 'File download',
      scenario: `Download ${new URL(url).pathname.split('/').pop()} from ${p.name}`,
      type: 'positive',
      priority: 'P2',
      testData: { file: url },
      steps: [`Request ${url}`],
      expectedResult: 'The file is delivered and is not empty',
      actions: [{ op: 'expectDownload', url }],
    });
  }
}

function navigationCases(inv: Inventory, site: SiteModel, add: (p: PageInfo, d: Draft) => void): void {
  const visited = new Set(inv.pages.map((p) => p.url));
  let count = 0;
  const done = new Set<string>();
  for (const model of site.pages) {
    const p = model.page;
    for (const link of p.navLinks) {
      const target = link.href !== undefined ? normalizeUrl(link.href, p.url) : undefined;
      // Only links whose destination was reached and confirmed during discovery have a known result.
      if (!target || target === p.url || !visited.has(target) || done.has(target) || count >= cfg.maxNavLinkTests) continue;
      if (inv.pages.find((x) => x.url === target)?.access !== p.access) continue;
      const nav = site.navigation.find((n) => JSON.stringify(n.locator) === JSON.stringify(link.locator));
      const element = nav ? `nav.${nav.key}` : memberKey(model, link.locator);
      if (!element) continue;
      done.add(target);
      count++;
      add(p, {
        feature: 'Navigation',
        scenario: `"${link.name}" link on ${p.name} leads to ${new URL(target).pathname}`,
        type: 'navigation',
        priority: 'P1',
        steps: [`Open ${p.url}`, `Click "${link.name}"`],
        expectedResult: `The browser arrives at ${target}`,
        actions: [{ op: 'open' }, { op: 'click', element }, { op: 'expectUrl', url: target }],
      });
      if (count === 1) {
        add(p, {
          feature: 'Navigation',
          scenario: `Visitor can go from ${p.name} to "${link.name}", reload, and return with the Back button`,
          type: 'e2e',
          priority: 'P2',
          steps: [`Open ${p.url}`, `Click "${link.name}"`, 'Reload', 'Press Back'],
          expectedResult: 'Each step shows the right page',
          actions: [
            { op: 'open' }, { op: 'click', element }, { op: 'expectUrl', url: target },
            { op: 'reload' }, { op: 'expectUrl', url: target }, { op: 'goBack' }, { op: 'expectUrl', url: p.url },
          ],
        });
      }
    }
  }
}

function authCases(inv: Inventory, add: (p: PageInfo, d: Draft) => void): void {
  const { auth } = inv;
  const login = inv.pages.find((p) => p.url === auth.loginUrl);
  if (!auth.detected || !login) return;
  const noAccount = auth.status === 'authenticated' ? undefined : `No working test account (${auth.detail ?? auth.status})`;
  add(login, {
    feature: 'Authentication',
    scenario: 'Sign in with a valid test account',
    type: 'auth',
    priority: 'P1',
    requiresAuth: false,
    usesCredentials: true,
    blockedReason: noAccount,
    testData: { account: 'approved test account (never stored)' },
    steps: [`Open ${login.url}`, 'Enter the test account', 'Submit'],
    expectedResult: 'The login form is replaced by signed-in content',
    actions: [{ op: 'open' }, { op: 'login', as: 'test-account', expect: 'success' }],
  });
  add(login, {
    feature: 'Authentication',
    scenario: 'Sign in with an unknown user is refused',
    type: 'negative',
    priority: 'P1',
    requiresAuth: false,
    testData: { user: 'a made-up user, one attempt' },
    steps: [`Open ${login.url}`, 'Enter a user that does not exist', 'Submit once'],
    expectedResult: 'The user stays on the login form',
    actions: [{ op: 'open' }, { op: 'login', as: 'unknown-user', expect: 'rejected' }],
  });
  add(login, {
    feature: 'Authentication',
    scenario: 'Sign in with empty fields is refused',
    type: 'negative',
    priority: 'P2',
    requiresAuth: false,
    steps: [`Open ${login.url}`, 'Submit without entering anything'],
    expectedResult: 'The user stays on the login form',
    actions: [{ op: 'open' }, { op: 'login', as: 'empty', expect: 'rejected' }],
  });
  const privatePages = inv.pages.filter((p) => p.access === 'private');
  for (const p of privatePages.slice(0, 3)) {
    add(p, {
      feature: 'Authorization',
      scenario: `${p.name} page is not available to signed-out visitors`,
      type: 'auth',
      priority: 'P1',
      requiresAuth: false,
      steps: [`Open ${p.url} without signing in`],
      expectedResult: 'A login form or an access-denied response is returned',
      actions: [{ op: 'expectLoginRequired', url: p.url }],
    });
  }
  if (privatePages[0]) {
    add(privatePages[0], {
      feature: 'Session management',
      scenario: 'The session survives a page reload',
      type: 'auth',
      priority: 'P1',
      steps: [`Open ${privatePages[0].url}`, 'Reload the page'],
      expectedResult: 'The user is still signed in',
      actions: [{ op: 'open' }, { op: 'reload' }, { op: 'expectStillSignedIn' }],
    });
    add(login, {
      feature: 'Session management',
      scenario: 'Signing out ends access to private pages',
      type: 'auth',
      priority: 'P1',
      requiresAuth: false,
      usesCredentials: true,
      blockedReason: noAccount ?? (auth.logoutFound ? undefined : 'No logout control was found'),
      steps: ['Sign in on a separate signed-out browser context', 'Click the logout control', `Open ${privatePages[0].url}`],
      expectedResult: 'The private page asks for a login again',
      actions: [{ op: 'open' }, { op: 'login', as: 'test-account', expect: 'success' }, { op: 'logoutAndExpectLoginRequired', url: privatePages[0].url }],
    });
  }
}

function siteCases(inv: Inventory, add: (p: PageInfo, d: Draft) => void): void {
  const home = inv.pages.find((p) => p.access === 'public') ?? inv.pages[0];
  if (!home) return;
  const url = `${inv.origin}/aata-page-that-does-not-exist`;
  add(home, {
    feature: 'Error handling',
    scenario: 'An unknown address shows a "not found" response',
    type: 'negative',
    priority: 'P3',
    testData: { url },
    steps: [`Open ${url}`],
    expectedResult: 'The site returns HTTP 404 or clearly says the page was not found',
    actions: [{ op: 'expectNotFound', url }],
  });
}

// --- Cases added by a person or by the Claude functional-testing agent ----------------------------

const str = z.string().max(2_000);
const el = z.string().regex(/^(nav\.)?[A-Za-z_$][\w$]*$/);
const actionSchema: z.ZodType<TestAction> = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('open') }),
  z.strictObject({ op: z.literal('expectTitle'), title: str }),
  z.strictObject({ op: z.literal('expectVisible'), element: el }),
  z.strictObject({ op: z.literal('expectNoPageErrors') }),
  z.strictObject({ op: z.literal('expectNoBrokenImages') }),
  z.strictObject({ op: z.literal('click'), element: el }),
  z.strictObject({ op: z.literal('expectUrl'), url: z.url() }),
  z.strictObject({ op: z.literal('goBack') }),
  z.strictObject({ op: z.literal('reload') }),
  z.strictObject({ op: z.literal('fill'), element: el, value: str }),
  z.strictObject({ op: z.literal('type'), element: el, value: str }),
  z.strictObject({ op: z.literal('fillForm'), form: el, data: z.record(z.string(), str) }),
  z.strictObject({ op: z.literal('select'), element: el, value: str }),
  z.strictObject({ op: z.literal('search'), element: el, value: str }),
  z.strictObject({ op: z.literal('upload'), element: el, fileName: z.string().regex(/^[\w.-]+$/) }),
  z.strictObject({ op: z.literal('expectValue'), element: el, value: str }),
  z.strictObject({ op: z.literal('expectMaxLength'), element: el, max: z.number().int().positive() }),
  z.strictObject({ op: z.literal('expectValidity'), element: el, state: z.enum(['valid', 'valueMissing', 'typeMismatch', 'rangeUnderflow', 'rangeOverflow']) }),
  z.strictObject({ op: z.literal('expectSearchHandled'), term: str }),
  z.strictObject({ op: z.literal('expectSubmitAccepted'), element: el }),
  z.strictObject({ op: z.literal('expectDialog') }),
  z.strictObject({ op: z.literal('clickAndExpectNewContent'), element: el }),
  z.strictObject({ op: z.literal('expectTable'), headers: z.array(str) }),
  z.strictObject({ op: z.literal('setViewport'), width: z.number().int().min(200).max(4000), height: z.number().int().min(200).max(4000) }),
  z.strictObject({ op: z.literal('expectNoHorizontalOverflow') }),
  z.strictObject({ op: z.literal('expectAccessible') }),
  z.strictObject({ op: z.literal('expectLinksHealthy'), urls: z.array(z.url()) }),
  z.strictObject({ op: z.literal('expectNotFound'), url: z.url() }),
  z.strictObject({ op: z.literal('openAndExpectApi'), path: z.string().startsWith('/') }),
  z.strictObject({ op: z.literal('expectDownload'), url: z.url() }),
  z.strictObject({ op: z.literal('login'), as: z.enum(['test-account', 'unknown-user', 'empty']), expect: z.enum(['success', 'rejected']) }),
  z.strictObject({ op: z.literal('expectStillSignedIn') }),
  z.strictObject({ op: z.literal('logoutAndExpectLoginRequired'), url: z.url() }),
  z.strictObject({ op: z.literal('expectLoginRequired'), url: z.url() }),
]);

const supplementalSchema = z.array(
  z.strictObject({
    page: z.string(),
    feature: str,
    scenario: str,
    type: z.enum(['smoke', 'functional', 'e2e', 'positive', 'negative', 'boundary', 'navigation', 'responsive', 'accessibility', 'api', 'auth']),
    priority: z.enum(['P1', 'P2', 'P3']),
    preconditions: z.array(str).default([]),
    testData: z.record(z.string(), str).default({}),
    steps: z.array(str).min(1),
    expectedResult: str,
    actions: z.array(actionSchema).min(1),
  }),
);

/** Validates extra cases against the action language, the site model and the approval rules. */
export function mergeSupplementalCases(cases: TestCase[], raw: unknown, inv: Inventory, site: SiteModel, opts: GeneratorOptions): TestCase[] {
  const extra = supplementalSchema.parse(raw);
  const out = [...cases];
  extra.forEach((c, i) => {
    const model = site.pages.find((m) => m.page.name === c.page);
    if (!model) throw new Error(`Supplemental case ${i + 1}: unknown page "${c.page}". Known pages: ${site.pages.map((m) => m.page.name).join(', ')}`);
    const members = new Set([...model.members.map((m) => m.key), ...site.navigation.map((n) => `nav.${n.key}`)]);
    let blockedReason: string | undefined;
    for (const a of c.actions) {
      if ('element' in a && !members.has(a.element)) throw new Error(`Supplemental case ${i + 1}: page "${c.page}" has no element "${a.element}".`);
      if (a.op === 'fillForm' && !model.forms.some((f) => f.key === a.form)) throw new Error(`Supplemental case ${i + 1}: page "${c.page}" has no form "${a.form}".`);
      const urls = 'url' in a ? [a.url] : 'urls' in a ? a.urls : [];
      for (const u of urls) if (new URL(u).origin !== inv.origin) throw new Error(`Supplemental case ${i + 1}: ${u} is outside ${inv.origin}.`);
      const submits = a.op === 'expectSubmitAccepted' || ((a.op === 'click' || a.op === 'clickAndExpectNewContent') && model.forms.some((f) => f.submitKey === a.element && f.info.kind !== 'search'));
      if (submits && !opts.allowFormSubmission) blockedReason = 'Submitting would send real data. Rerun with --allow-form-submission on a test environment';
    }
    if (out.some((o) => o.page === c.page && o.scenario === c.scenario)) return;
    out.push({
      ...c,
      id: `TC-${String(out.length + 1).padStart(3, '0')}`,
      module: moduleOf(model.page),
      pageUrl: model.page.url,
      requiresAuth: model.page.access === 'private',
      usesCredentials: c.actions.some((a) => a.op === 'login' && a.as === 'test-account'),
      automationStatus: blockedReason ? 'blocked' : 'automated',
      ...(blockedReason && { blockedReason }),
      actions: blockedReason ? [] : c.actions,
    });
  });
  return out;
}

export function testCasesMarkdown(cases: TestCase[], target: string): string {
  const cell = (s: string) => s.replaceAll('|', '\\|').replace(/\s+/g, ' ');
  const out = [`# Functional test cases: ${target}`, '', `Total: ${cases.length} (${cases.filter((c) => c.automationStatus === 'automated').length} automated, ${cases.filter((c) => c.automationStatus === 'blocked').length} blocked)`, '', '| ID | Priority | Page | Feature | Scenario | Type | Status |', '|---|---|---|---|---|---|---|'];
  out.push(...cases.map((c) => `| ${c.id} | ${c.priority} | ${cell(c.page)} | ${cell(c.feature)} | ${cell(c.scenario)} | ${c.type} | ${c.automationStatus} |`));
  for (const c of cases) {
    out.push('', `## ${c.id}: ${c.scenario}`, '', `- Module: ${c.module}`, `- Page: ${c.page} (${c.pageUrl})`, `- Feature: ${c.feature}`, `- Priority: ${c.priority}`, `- Preconditions: ${c.preconditions.join('; ')}`, `- Test data: ${Object.entries(c.testData).map(([k, v]) => `${k} = ${v}`).join('; ') || 'none'}`, `- Requires authentication: ${c.requiresAuth ? 'yes' : 'no'}`, `- Automation status: ${c.automationStatus}${c.blockedReason ? ` (${c.blockedReason})` : ''}`, `- Script: ${c.specFile ?? 'none'}`, '- Steps:', ...c.steps.map((s, i) => `  ${i + 1}. ${s}`), `- Expected result: ${c.expectedResult}`);
  }
  return out.join('\n') + '\n';
}
