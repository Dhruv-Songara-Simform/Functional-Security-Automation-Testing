import path from 'node:path';
import type { Page } from 'playwright';
import { agentConfig } from '../../config/agent.config';
import { ROOT } from '../../config/environment.config';
import { analyzeFailures, failureMarkdown } from '../analysis/failure-analyzer';
import { findLogout, passwordField, submitLogin, waitForOutcome, type LoginOutcome } from '../browser/authentication-manager';
import { verifySharedSession } from '../browser/session-validator';
import { inventoryMarkdown } from '../discovery/page-inventory';
import { siteMapHtml } from '../discovery/sitemap-generator';
import { WebsiteExplorer, isBotChallenge, settle, type ExploreResult } from '../discovery/website-explorer';
import { executeFunctionalTests, validateGeneratedCode } from '../execution/functional-executor';
import { executeSecurityTests } from '../execution/security-executor';
import { buildSiteModel } from '../generation/page-model';
import { generateTestCases, mergeSupplementalCases, testCasesMarkdown } from '../generation/test-case-generator';
import { writeAutomation } from '../generation/test-spec-generator';
import { countResults, functionalReportHtml } from '../reporting/functional-reporter';
import { finalSummaryMarkdown, writeReport } from '../reporting/report-generator';
import { securityReportHtml } from '../reporting/security-reporter';
import { ScopeValidator } from '../security/scope-validator';
import { buildScope, deniedScope, generateSecurityTestCases, securityCasesMarkdown } from '../security/security-orchestrator';
import { ZapAdapter } from '../security/zap-adapter';
import { STAGES, type AuthInfo, type FunctionalResults, type Inventory, type SecurityScope, type SecurityTestCase, type StageName, type TestCase } from '../types';
import { BlockedError, errorMessage } from '../utils/error-handler';
import { registerCredentials } from '../utils/secrets-manager';
import { isLoopback, normalizeUrl, sameSite } from '../utils/url-validator';
import type { AgentContext } from './agent-context';
import { WorkflowManager, type Stage } from './workflow-manager';

const FILES = {
  target: 'discovery/target.json',
  public: 'discovery/public-pages.json',
  auth: 'discovery/authentication.json',
  private: 'discovery/private-pages.json',
  inventory: 'discovery/website-inventory.json',
  supplemental: 'test-cases/supplemental-test-cases.json',
  model: 'test-cases/page-elements.json',
  cases: 'test-cases/functional-test-cases.json',
  results: 'test-results/functional-results.json',
  failures: 'analysis/failure-analysis.json',
  scope: 'security/scope.json',
  securityCases: 'test-cases/security-test-cases.json',
  securityResults: 'security/results.json',
} as const;

interface Target {
  baseUrl: string;
  origin: string;
}

/** Implements the stages. All decisions about order, reuse and blocking live in WorkflowManager. */
export class Orchestrator {
  constructor(private readonly ctx: AgentContext) {}

  async run(only?: StageName[]): Promise<string> {
    const { ctx } = this;
    const interrupt = () => {
      ctx.log.warn(`Interrupted. Continue later with: npm run agent -- --resume ${ctx.manifest.siteId}/${ctx.manifest.runId}`);
      void ctx.session.close().finally(() => process.exit(130));
    };
    process.once('SIGINT', interrupt);
    ctx.state.save();
    try {
      await new WorkflowManager(ctx.state, ctx.log).run(this.stages(), only);
    } finally {
      process.off('SIGINT', interrupt);
      await ctx.session.close().catch((e: unknown) => ctx.log.warn(`Closing the browser session failed: ${errorMessage(e)}`));
      ctx.credentials = undefined;
    }
    const status = ctx.state.conclude(STAGES);
    if (!only || only.includes('summary')) this.writeSummary(); // again, now with the final stage statuses
    return status;
  }

  private stages(): Stage[] {
    const s = (name: StageName, step: number, label: string, needs: StageName[], run: () => Promise<string | void>, always = false): Stage => ({ name, step, label, needs, run, always });
    return [
      s('initialize', 1, 'Validating website', [], () => this.initialize(), true),
      s('explore-public', 3, 'Exploring website', ['initialize'], () => this.explorePublic()),
      s('authenticate', 4, 'Checking authentication', ['explore-public'], () => this.authenticate()),
      s('explore-private', 4, 'Checking authentication', ['authenticate'], () => this.explorePrivate()),
      s('inventory', 4, 'Checking authentication', ['explore-public'], () => this.inventory()),
      s('generate-test-cases', 5, 'Generating test cases', ['inventory'], () => this.generateCases()),
      s('generate-code', 6, 'Generating page objects and test scripts', ['generate-test-cases'], () => this.generateCode()),
      s('validate-code', 6, 'Generating page objects and test scripts', ['generate-code'], () => this.validateCode()),
      s('execute-functional', 7, 'Executing functional tests', ['initialize', 'validate-code'], () => this.executeFunctional()),
      s('analyze-failures', 8, 'Analyzing failures', ['execute-functional'], () => this.analyze()),
      s('functional-report', 8, 'Analyzing failures', ['analyze-failures'], () => this.functionalReport()),
      s('security-scope', 9, 'Performing authorized security checks', ['inventory'], () => this.securityScope()),
      s('security-test-cases', 9, 'Performing authorized security checks', ['security-scope'], () => this.securityCases()),
      s('security-execute', 9, 'Performing authorized security checks', ['initialize', 'security-test-cases'], () => this.securityExecute()),
      s('security-report', 10, 'Generating reports', ['security-execute'], () => this.securityReport()),
      s('summary', 10, 'Generating reports', [], async () => this.writeSummary(), true),
    ];
  }

  private read<T>(file: string): T {
    return this.ctx.artifacts.readJson<T>(file);
  }
  private optional<T>(file: string): T | undefined {
    return this.ctx.artifacts.exists(file) ? this.read<T>(file) : undefined;
  }

  // --- Session ---------------------------------------------------------------------------------

  private async initialize(): Promise<string> {
    const { ctx } = this;
    ctx.log.info('[2/10] Starting the shared browser...');
    await ctx.session.start();
    ctx.manifest.browserVersion = ctx.session.browser.version();
    const check = await verifySharedSession(ctx.session.context, ctx.session.connectUrl);
    if (!check.consistent) throw new Error(`Two connections did not reach the same browser session: ${JSON.stringify(check)}`);
    if (!ctx.artifacts.exists(FILES.target)) ctx.artifacts.writeJson(FILES.target, await this.resolveTarget(ctx.manifest.websiteUrl));
    return `Shared browser session verified (Chromium ${ctx.manifest.browserVersion})`;
  }

  /** Follows the entry redirect once. Only a "www." or http/https change is accepted without asking. */
  private async resolveTarget(url: string): Promise<Target> {
    const page = await this.ctx.session.newPage();
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: agentConfig.discovery.navigationTimeoutMs });
      await settle(page);
      const status = response?.status() ?? 0;
      const text = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '');
      if (isBotChallenge(status, await page.title(), text)) throw new BlockedError(`The site answered with an anti-bot challenge (HTTP ${status}). The agent does not bypass such protection. Ask the site owner to allow the test browser, or use a test environment.`);
      if (status >= 400) throw new Error(`${url} answered HTTP ${status}.`);
      const final = page.url();
      if (!sameSite(url, final) && !(await passwordField(page).isVisible())) throw new BlockedError(`${url} redirects to ${new URL(final).origin}, which is a different site. If that is the application you want to test, start again with that address.`);
      // A single sign-on wall leaves the site; the entry URL then stays the base.
      const base = sameSite(url, final) ? final : url;
      return { baseUrl: normalizeUrl(base) ?? base, origin: new URL(base).origin };
    } finally {
      await page.close();
    }
  }

  // --- Discovery -------------------------------------------------------------------------------

  private explorer(): WebsiteExplorer {
    const { session, evidence, log } = this.ctx;
    return new WebsiteExplorer(session.browser, session.context, evidence, log);
  }

  private async explorePublic(): Promise<string> {
    const { baseUrl, origin } = this.read<Target>(FILES.target);
    const { maxPages, maxDepth } = agentConfig.discovery;
    const result = await this.explorer().explore({ origin, seeds: [baseUrl, `${origin}/`], access: 'public', maxPages, maxDepth, useSitemap: true, alreadyVisited: [] });
    if (!result.pages.length && !result.inaccessible.some((p) => /outside the approved origin/.test(p.reason))) {
      throw new Error(`No page could be read. ${result.inaccessible[0] ? `${result.inaccessible[0].url}: ${result.inaccessible[0].reason}` : ''}`);
    }
    this.ctx.artifacts.writeJson(FILES.public, result);
    return `${result.pages.length} public pages discovered`;
  }

  private detectLogin(): AuthInfo {
    const target = this.read<Target>(FILES.target);
    const found = this.read<ExploreResult>(FILES.public);
    const withForm = (kind: string) => found.pages.find((p) => p.forms.some((f) => f.kind === kind && f.fields.some((x) => x.visible)));
    const login = withForm('login');
    const external = login ? undefined : found.inaccessible.find((p) => /outside the approved origin/.test(p.reason) && (p.url === target.baseUrl || /log-?in|sign-?in|auth|sso/i.test(p.url)));
    return {
      detected: !!login || !!external,
      loginUrl: login?.url ?? external?.url,
      registrationUrl: withForm('registration')?.url,
      passwordResetUrl: withForm('password-reset')?.url,
      loginWall: login?.url === target.baseUrl || external?.url === target.baseUrl,
      external: !!external,
      status: 'not-required',
    };
  }

  private async authenticate(): Promise<string> {
    const { ctx } = this;
    const auth = this.detectLogin();
    const save = (status: AuthInfo['status'], detail?: string) => ctx.artifacts.writeJson(FILES.auth, { ...auth, status, detail });
    if (!auth.detected) {
      save('not-required');
      return 'No login form found';
    }
    ctx.log.detail(`Login detected at ${auth.loginUrl}`);
    try {
      auth.landingUrl = await this.signIn(auth);
    } catch (e) {
      save(e instanceof BlockedError ? 'skipped' : 'failed', errorMessage(e).split('\n')[0]);
      throw e;
    }
    const page = await ctx.session.newPage();
    try {
      await page.goto(auth.landingUrl, { waitUntil: 'domcontentloaded' });
      await settle(page);
      auth.logoutFound = !!(await findLogout(page));
    } finally {
      await page.close();
    }
    save('authenticated');
    return 'Signed in with the test account';
  }

  /** Signs the shared session in and returns the landing page. Throws BlockedError when input is missing. */
  private async signIn(auth: AuthInfo): Promise<string> {
    const { ctx } = this;
    const fromEnvironment = !!ctx.credentials;
    if (auth.external) return this.manualSignIn(auth, 'Sign-in happens on another site (single sign-on)');
    // Two attempts at most, and one for stored credentials, so that no account gets locked.
    for (let attempt = 1; attempt <= (fromEnvironment ? 1 : 2); attempt++) {
      if (!ctx.credentials) {
        const username = await ctx.prompter.ask('      Test account user name (leave empty to skip signed-in testing): ');
        if (!username) throw new BlockedError('No test account was provided, so signed-in pages were not tested');
        const password = await ctx.prompter.ask('      Test account password (hidden): ', true);
        ctx.credentials = registerCredentials({ username, password });
      }
      const page = await ctx.session.newPage();
      try {
        await page.goto(auth.loginUrl!, { waitUntil: 'domcontentloaded' });
        await settle(page);
        if (new URL(page.url()).origin !== new URL(auth.loginUrl!).origin) throw new Error('The login page moved to another origin, so the credentials were not entered.');
        // A resumed shared session may still be signed in.
        if (!(await passwordField(page).isVisible()) && (await findLogout(page))) return await this.signedInAt(page);
        const before = page.url();
        let outcome = await submitLogin(page, ctx.credentials);
        if (outcome.status === 'challenge') outcome = await this.manualChallenge(page, outcome, before);
        if (outcome.status === 'success') return await this.signedInAt(page);
        ctx.log.warn(`Login did not succeed: ${outcome.evidence}`);
        ctx.credentials = undefined;
        if (attempt === (fromEnvironment ? 1 : 2)) throw new Error(`Login did not succeed: ${outcome.evidence}`);
      } finally {
        await page.close();
      }
    }
    throw new Error('Login did not succeed.');
  }

  private async signedInAt(page: Page): Promise<string> {
    await settle(page);
    this.ctx.signedIn = true;
    await this.ctx.session.rememberState();
    return normalizeUrl(page.url()) ?? page.url();
  }

  private async askPerson(reason: string): Promise<void> {
    const { ctx } = this;
    if (!ctx.prompter.interactive || !ctx.session.canInteractManually) {
      throw new BlockedError(`${reason}. A person has to complete this: run "npm run agent -- --resume ${ctx.manifest.siteId}/${ctx.manifest.runId} --headed" in a terminal`);
    }
    console.log(`\n      ${reason}.\n      Complete it in the open browser window.`);
    if (!/^(y|yes|done)$/i.test(await ctx.prompter.ask('      Type "done" when you have finished (or press Enter to skip): '))) throw new BlockedError(`${reason} and it was skipped`);
  }

  private async manualChallenge(page: Page, outcome: LoginOutcome, before: string): Promise<LoginOutcome> {
    await page.bringToFront();
    await this.askPerson(outcome.evidence);
    return waitForOutcome(page, before, 15_000);
  }

  private async manualSignIn(auth: AuthInfo, reason: string): Promise<string> {
    const { origin } = this.read<Target>(FILES.target);
    const page = await this.ctx.session.newPage();
    try {
      await page.goto(auth.loginUrl!, { waitUntil: 'domcontentloaded' });
      await page.bringToFront();
      await this.askPerson(reason);
      if (new URL(page.url()).origin !== origin) throw new Error(`The browser is still at ${new URL(page.url()).origin}, so the sign-in is not complete.`);
      return await this.signedInAt(page);
    } finally {
      await page.close();
    }
  }

  /** Resumed runs and replaced sessions have to sign in again before they touch private pages. */
  private async ensureReady(): Promise<void> {
    const { ctx } = this;
    if (await ctx.session.ensureAlive() === 'recreated') ctx.log.warn('The browser session was replaced and its state restored');
    const auth = this.optional<AuthInfo>(FILES.auth);
    if (auth?.status !== 'authenticated') return;
    if (ctx.signedIn && (await this.stillSignedIn(auth))) return;
    ctx.log.detail('Signing in again');
    ctx.signedIn = false;
    await this.signIn(auth);
  }

  private async stillSignedIn(auth: AuthInfo): Promise<boolean> {
    const page = await this.ctx.session.newPage();
    try {
      const response = await page.goto(auth.landingUrl!, { waitUntil: 'domcontentloaded' });
      await settle(page);
      return ![401, 403].includes(response?.status() ?? 200) && !(await passwordField(page).isVisible());
    } finally {
      await page.close();
    }
  }

  private async explorePrivate(): Promise<string> {
    const auth = this.read<AuthInfo>(FILES.auth);
    if (auth.status !== 'authenticated') {
      this.ctx.artifacts.writeJson(FILES.private, { pages: [], inaccessible: [], skipped: [], pending: 0 } satisfies ExploreResult);
      return 'No signed-in area';
    }
    await this.ensureReady();
    const { baseUrl, origin } = this.read<Target>(FILES.target);
    const known = this.read<ExploreResult>(FILES.public).pages;
    const { maxPages, maxDepth } = agentConfig.discovery;
    const result = await this.explorer().explore({
      origin, seeds: [auth.landingUrl!, baseUrl], access: 'private', maxDepth, useSitemap: false, alreadyVisited: known,
      // A large public site must not use up the whole budget.
      maxPages: Math.max(maxPages - known.length, Math.ceil(maxPages / 2)),
    });
    this.ctx.artifacts.writeJson(FILES.private, result);
    return `${result.pages.length} more pages discovered after signing in`;
  }

  private async inventory(): Promise<string> {
    const { artifacts, state, manifest } = this.ctx;
    const target = this.read<Target>(FILES.target);
    const pub = this.read<ExploreResult>(FILES.public);
    const priv = this.optional<ExploreResult>(FILES.private) ?? { pages: [], inaccessible: [], skipped: [], pending: 0 };
    const auth = this.optional<AuthInfo>(FILES.auth) ?? { detected: false, loginWall: false, status: 'not-required' as const };
    const pages = [...pub.pages, ...priv.pages];
    const urls = new Set(pages.map((p) => p.url));
    const dedupe = <T extends { url: string }>(xs: T[]) => [...new Map(xs.filter((x) => !urls.has(x.url)).map((x) => [x.url, x])).values()];
    const skipped = dedupe([...pub.skipped, ...priv.skipped]);
    const pending = pub.pending + priv.pending;
    const { maxPages, maxDepth } = agentConfig.discovery;
    const inv: Inventory = {
      targetUrl: manifest.websiteUrl, ...target, generatedAt: new Date().toISOString(), pages, skipped, auth,
      inaccessible: dedupe([...pub.inaccessible, ...priv.inaccessible]),
      coverage: { visited: pages.length, queuedNotVisited: pending + skipped.filter((s) => /already covered|depth limit/.test(s.reason)).length, limitReached: pending > 0, maxPages, maxDepth },
    };
    artifacts.writeJson(FILES.inventory, inv);
    artifacts.writeText('discovery/website-inventory.md', inventoryMarkdown(inv));
    artifacts.writeText('discovery/site-map.html', siteMapHtml(inv));
    state.count({ pages: pages.length });
    return `Inventory written: ${pages.length} pages${pending ? ' (page limit reached, coverage is partial)' : ''}`;
  }

  // --- Functional testing ----------------------------------------------------------------------

  private async generateCases(): Promise<string> {
    const { artifacts, state, manifest, options } = this.ctx;
    const inv = this.read<Inventory>(FILES.inventory);
    const site = buildSiteModel(inv);
    manifest.options.allowFormSubmission ||= options.allowFormSubmission;
    let cases = generateTestCases(inv, site, manifest.options);
    const generated = cases.length;
    const extra = this.optional<unknown>(FILES.supplemental);
    if (extra) cases = mergeSupplementalCases(cases, extra, inv, site, manifest.options);
    artifacts.writeJson(FILES.cases, cases);
    artifacts.writeText('test-cases/functional-test-cases.md', testCasesMarkdown(cases, inv.baseUrl));
    // The names that supplemental cases may refer to.
    artifacts.writeJson(FILES.model, { navigation: site.navigation.map((n) => ({ element: `nav.${n.key}`, text: n.description })), pages: site.pages.map((m) => ({ page: m.page.name, url: m.page.url, elements: m.members.map((x) => ({ element: x.key, text: x.description })), forms: m.forms.map((f) => ({ form: f.key, kind: f.info.kind, fields: f.fields.map((x) => x.param) })) })) });
    const blocked = cases.filter((c) => c.automationStatus === 'blocked').length;
    state.count({ testCases: cases.length, blockedTestCases: blocked });
    return `${cases.length} test cases (${blocked} blocked${cases.length > generated ? `, ${cases.length - generated} supplemental` : ''})`;
  }

  private async generateCode(): Promise<string> {
    const { artifacts } = this.ctx;
    const inv = this.read<Inventory>(FILES.inventory);
    const cases = this.read<TestCase[]>(FILES.cases);
    const base = path.relative(artifacts.path('tests'), path.join(ROOT, 'tsconfig.json')).split(path.sep).join('/');
    const files = writeAutomation(artifacts, buildSiteModel(inv), cases, base);
    artifacts.writeJson(FILES.cases, cases); // now with the script that covers each case
    artifacts.writeText('test-cases/functional-test-cases.md', testCasesMarkdown(cases, inv.baseUrl));
    return `${files.filter((f) => f.includes('/pages/')).length} page objects and ${files.filter((f) => f.includes('/specs/')).length} spec files`;
  }

  private async validateCode(): Promise<string> {
    const { specs, tests } = await validateGeneratedCode(this.ctx.artifacts, this.read<TestCase[]>(FILES.cases));
    return `Generated code compiles: ${tests} tests in ${specs} files`;
  }

  private async executeFunctional(): Promise<string> {
    const { ctx } = this;
    await this.ensureReady();
    const cases = this.read<TestCase[]>(FILES.cases);
    const total = cases.filter((c) => c.automationStatus === 'automated').length;
    const counts: Record<string, number> = { passed: 0, failed: 0, blocked: 0, skipped: 0 };
    let done = 0;
    const results = await executeFunctionalTests(ctx.artifacts, cases, {
      session: ctx.session,
      signedIn: ctx.signedIn,
      credentials: ctx.credentials,
      onProgress: (title, status) => {
        counts[status]++;
        done++;
        const line = `      ${done}/${total}  ${counts.passed} passed, ${counts.failed} failed`;
        if (process.stdout.isTTY) process.stdout.write(`\r${line}`);
        else if (done % 25 === 0) ctx.log.info(line);
        ctx.log.debug(`${status}: ${title}`);
      },
    });
    if (process.stdout.isTTY) process.stdout.write('\r');
    ctx.artifacts.writeJson(FILES.results, results);
    const c = countResults(results.results);
    ctx.state.count({ passed: c.passed, failed: c.failed, skipped: c.skipped, blocked: c.blocked, flaky: c.flaky });
    return `${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped${c.flaky ? `, ${c.flaky} passed only on retry` : ''}`;
  }

  private async analyze(): Promise<string> {
    const { artifacts } = this.ctx;
    const inv = this.read<Inventory>(FILES.inventory);
    const results = this.read<FunctionalResults>(FILES.results);
    const failures = analyzeFailures(results, this.read<TestCase[]>(FILES.cases), inv.origin);
    const category = new Map(failures.map((f) => [f.testCaseId, f.category]));
    for (const r of results.results) r.classification = category.get(r.testCaseId);
    artifacts.writeJson(FILES.results, results);
    artifacts.writeJson(FILES.failures, failures);
    artifacts.writeText('analysis/failure-analysis.md', failureMarkdown(failures, inv.baseUrl));
    return failures.length ? `${failures.length} failures in ${new Set(failures.map((f) => f.groupKey)).size} groups` : 'No failure to analyze';
  }

  private async functionalReport(): Promise<string> {
    const { manifest, paths } = this.ctx;
    const html = functionalReportHtml({
      manifest, inventory: this.read(FILES.inventory), cases: this.read(FILES.cases), results: this.read(FILES.results), failures: this.read(FILES.failures),
      artifactsDir: paths.artifacts, reportDir: paths.functionalReport,
    });
    writeReport(paths.functionalReport, html);
    return 'Functional report written';
  }

  // --- Security testing ------------------------------------------------------------------------

  private async securityScope(): Promise<string> {
    const { ctx } = this;
    const { origin } = this.read<Inventory>(FILES.inventory);
    let scope: SecurityScope;
    try {
      scope = await this.requestScope(origin);
    } catch (e) {
      if (e instanceof BlockedError) ctx.artifacts.writeJson(FILES.scope, deniedScope(origin, e.message));
      throw e;
    }
    ctx.artifacts.writeJson(FILES.scope, scope);
    return `Approved: ${scope.allowedHosts.join(', ')} (${scope.methods.join(', ')})`;
  }

  private async requestScope(origin: string): Promise<SecurityScope> {
    const { options: o, prompter } = this.ctx;
    const { host, hostname } = new URL(origin);
    if (o.security === 'skip') throw new BlockedError('Security testing was skipped on request');
    if (o.security) {
      return buildScope(origin, { authorizedBy: o.authorizedBy!, environment: o.environment ?? 'unknown', excludedPaths: o.excludedPaths, allowedPaths: o.allowedPaths, additionalHosts: o.additionalHosts, active: o.security === 'active', storedInput: o.storedInput });
    }
    if (!prompter.interactive) throw new BlockedError('Security testing needs authorization, and nobody could be asked');
    console.log(`\n      Security testing needs your authorization. Scope: ${host} only. Subdomains and\n      third-party services are not included.`);
    if (!(await prompter.confirm(`      Do you own ${host}, or have permission to security-test it?`))) throw new BlockedError('Security testing was not authorized');
    const authorizedBy = o.authorizedBy ?? (await prompter.ask('      Your name, recorded with the authorization: '));
    if (!authorizedBy) throw new BlockedError('Security testing was not authorized (no name given)');
    const answer = o.environment ?? (isLoopback(hostname) ? 'development' : (await prompter.ask('      Environment (production / staging / development): ')).toLowerCase());
    const environment = (['production', 'staging', 'development'] as const).find((e) => e === answer) ?? 'unknown';
    const excluded = o.excludedPaths.length ? o.excludedPaths : (await prompter.ask('      Paths to exclude, separated by commas (Enter for none): ')).split(',').map((p) => p.trim()).filter(Boolean).map((p) => (p.startsWith('/') ? p : `/${p}`));
    const active = await prompter.confirm('      Also run active checks? They send harmless probe values, slowly, and change nothing.');
    return buildScope(origin, { authorizedBy, environment, excludedPaths: excluded, allowedPaths: o.allowedPaths, additionalHosts: o.additionalHosts, active, storedInput: false });
  }

  private async securityCases(): Promise<string> {
    const { env, state } = this.ctx;
    const inv = this.read<Inventory>(FILES.inventory);
    const cases = generateSecurityTestCases(inv, this.read<SecurityScope>(FILES.scope), !!env.ZAP_API_URL);
    this.writeSecurityCases(cases, inv);
    state.count({ securityChecks: cases.length });
    return `${cases.length} security checks prepared`;
  }

  private writeSecurityCases(cases: SecurityTestCase[], inv: Inventory): void {
    this.ctx.artifacts.writeJson(FILES.securityCases, cases);
    this.ctx.artifacts.writeText('test-cases/security-test-cases.md', securityCasesMarkdown(cases, inv.baseUrl));
  }

  private async securityExecute(): Promise<string> {
    const { ctx } = this;
    await this.ensureReady();
    const inventory = this.read<Inventory>(FILES.inventory);
    const { env } = ctx;
    const results = await executeSecurityTests(this.read<SecurityTestCase[]>(FILES.securityCases), {
      inventory,
      scope: new ScopeValidator(this.read<SecurityScope>(FILES.scope)),
      session: ctx.session,
      credentials: ctx.credentials,
      secondCredentials: ctx.secondCredentials,
      ownedRecordUrls: (env.AGENT_OWNED_RECORD_URLS ?? '').split(',').map((u) => u.trim()).filter(Boolean),
      zap: env.ZAP_API_URL ? new ZapAdapter(env.ZAP_API_URL, env.ZAP_API_KEY) : undefined,
      onProgress: (c) => ctx.log.debug(`${c.id} ${c.status}: ${c.title} - ${c.detail ?? ''}`),
    });
    ctx.artifacts.writeJson(FILES.securityResults, results);
    this.writeSecurityCases(results.cases, inventory);
    const n = (s: SecurityTestCase['status']) => results.cases.filter((c) => c.status === s).length;
    ctx.state.count({ securityPassed: n('passed'), securityFailed: n('failed'), securityBlocked: n('blocked'), securityErrors: n('error'), findings: results.findings.length });
    return `${n('passed')} passed, ${n('failed')} failed, ${n('blocked')} blocked, ${n('error')} errors, ${n('not-applicable')} not applicable; ${results.findings.length} findings`;
  }

  private async securityReport(): Promise<string> {
    const { manifest, paths } = this.ctx;
    writeReport(paths.securityReport, securityReportHtml(manifest, this.read(FILES.scope), this.read(FILES.securityResults)));
    return 'Security report written';
  }

  private writeSummary(): void {
    const { artifacts, manifest, paths, state } = this.ctx;
    const done = (s: StageName) => state.statusOf(s) === 'completed';
    const link = (dir: string) => path.relative(ROOT, path.join(dir, 'index.html')).split(path.sep).join('/');
    artifacts.writeText('final-summary.md', finalSummaryMarkdown({
      manifest,
      inventory: done('inventory') ? this.read(FILES.inventory) : undefined,
      functional: done('execute-functional') ? this.read(FILES.results) : undefined,
      scope: this.optional(FILES.scope),
      security: done('security-execute') ? this.read(FILES.securityResults) : undefined,
      reports: { functional: done('functional-report') ? link(paths.functionalReport) : undefined, security: done('security-report') ? link(paths.securityReport) : undefined },
    }));
  }
}
