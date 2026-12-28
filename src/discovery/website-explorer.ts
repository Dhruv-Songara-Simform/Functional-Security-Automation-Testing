import type { Browser, BrowserContext, Page, Response } from 'playwright';
import { agentConfig } from '../../config/agent.config';
import { passwordField, requiresLogin } from '../browser/authentication-manager';
import type { EvidenceManager } from '../storage/evidence-manager';
import type { ApiCall, ElementInfo, InaccessiblePage, PageInfo } from '../types';
import { errorMessage } from '../utils/error-handler';
import type { Logger } from '../utils/logger';
import { isUnsafeLabel, normalizeUrl, urlTemplate } from '../utils/url-validator';
import { ComponentDetector } from './component-detector';
import { CrawlQueue, sitemapUrls } from './link-discovery';
import { settleScript, type ProbeElement, type ProbeResult } from './page-probe';

const cfg = agentConfig.discovery;
const NOT_FOUND = /not found|\b404\b|doesn.t exist|does not exist|can.t find|cannot find|no longer available/i;
const PROBE_WORDS = /^(view|details?|more|open|show|menu|learn|read|explore|see|browse|all)\b/i;

export interface ExploreOptions {
  origin: string;
  seeds: string[];
  access: 'public' | 'private';
  maxPages: number;
  maxDepth: number;
  useSitemap: boolean;
  alreadyVisited: PageInfo[];
  loginUrl?: string;
}

export interface ExploreResult {
  pages: PageInfo[];
  inaccessible: InaccessiblePage[];
  skipped: { url: string; reason: string }[];
  pending: number;
}

export async function settle(page: Page): Promise<void> {
  try {
    await page.evaluate(settleScript(cfg.settleQuietMs, cfg.settleMaxMs));
  } catch {
    await page.waitForLoadState('domcontentloaded').catch(() => undefined); // navigated while settling
  }
}

/** Recognises anti-bot interstitials, which must be reported rather than worked around. */
export function isBotChallenge(status: number, title: string, text: string): boolean {
  return (
    /just a moment|attention required|access denied|are you a robot|verify you are human|security check/i.test(title) ||
    ([403, 429, 503].includes(status) && /captcha|verify you are human|unusual traffic|checking your browser/i.test(text))
  );
}

class PageRecorder {
  readonly consoleErrors: string[] = [];
  readonly pageErrors: string[] = [];
  readonly failedRequests: string[] = [];
  readonly insecure = new Set<string>();
  readonly api = new Map<string, ApiCall>();

  constructor(page: Page, origin: string, authenticated: boolean) {
    page.on('console', (m) => m.type() === 'error' && this.consoleErrors.length < 20 && this.consoleErrors.push(m.text().slice(0, 300)));
    page.on('pageerror', (e) => this.pageErrors.length < 20 && this.pageErrors.push(e.message.slice(0, 300)));
    page.on('requestfailed', (r) => {
      // Aborted requests are normal when the page moves on.
      if (this.failedRequests.length < 20 && r.failure()?.errorText !== 'net::ERR_ABORTED') {
        this.failedRequests.push(`${r.method()} ${r.url()} - ${r.failure()?.errorText ?? 'failed'}`);
      }
    });
    page.on('request', (r) => {
      if (page.url().startsWith('https:') && r.url().startsWith('http:')) this.insecure.add(r.url());
    });
    page.on('response', (r) => {
      const request = r.request();
      if (!['xhr', 'fetch'].includes(request.resourceType()) || new URL(r.url()).origin !== origin) return;
      this.api.set(`${request.method()} ${r.url()}`, {
        method: request.method(),
        url: r.url(),
        status: r.status(),
        contentType: r.headers()['content-type'] ?? '',
        authenticated,
      });
    });
    page.on('dialog', (d) => void d.dismiss().catch(() => undefined));
  }
}

/** Queue-based crawler. It reads pages and opens menus or dialogs; it never submits a form. */
export class WebsiteExplorer {
  private unknownPage?: Promise<string>;

  constructor(
    private readonly browser: Browser,
    private readonly context: BrowserContext,
    private readonly evidence: EvidenceManager,
    private readonly log: Logger,
  ) {}

  async explore(opts: ExploreOptions): Promise<ExploreResult> {
    const queue = new CrawlQueue(opts.origin, { maxDepth: opts.maxDepth, maxPagesPerTemplate: cfg.maxPagesPerTemplate });
    const visited = new Set(opts.alreadyVisited.map((p) => normalizeUrl(p.url)));
    const probedTemplates = new Set(opts.alreadyVisited.map((p) => p.template));
    const result: ExploreResult = { pages: [], inaccessible: [], skipped: [], pending: 0 };
    const names = new Set(opts.alreadyVisited.map((p) => p.name));

    for (const seed of opts.seeds) queue.add(seed, 0);
    if (opts.useSitemap) for (const url of await sitemapUrls(this.context.request, opts.origin)) queue.add(url, 1);

    let loads = 0;
    for (let item = queue.next(); item; item = queue.next()) {
      // Pages re-read only for their links also count, so the crawl always ends.
      if (result.pages.length >= opts.maxPages || loads++ >= opts.maxPages * 2) {
        result.pending = queue.pending + 1;
        break;
      }
      const page = await this.context.newPage();
      const recorder = new PageRecorder(page, opts.origin, opts.access === 'private');
      try {
        const started = Date.now();
        const response = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: cfg.navigationTimeoutMs });
        await settle(page);
        const loadMs = Date.now() - started;
        const finalUrl = normalizeUrl(page.url()) ?? page.url();
        const status = response?.status() ?? 200;
        const reject = (reason: string) => result.inaccessible.push({ url: item.url, reason, parentUrl: item.parentUrl });

        if (new URL(finalUrl).origin !== opts.origin) {
          reject(`redirects outside the approved origin (${new URL(finalUrl).origin})`);
          continue;
        }
        const detector = new ComponentDetector(page);
        const probe = await detector.probe();
        if (isBotChallenge(status, probe.title, probe.text)) {
          reject(`blocked by an anti-bot challenge (HTTP ${status})`);
          continue;
        }
        if (status >= 400 && !(status === 404 && (await this.rendersOwnContent(probe.text, probe.title, finalUrl, opts.origin)))) {
          reject(`HTTP ${status}`);
          continue;
        }
        if (finalUrl !== item.url) {
          queue.markSeen(finalUrl);
          const showsLogin = await passwordField(page).isVisible();
          if (showsLogin && visited.has(finalUrl)) reject('requires login');
        }
        for (const link of probe.links) queue.add(link, item.depth + 1, finalUrl);
        if (visited.has(finalUrl)) continue;
        visited.add(finalUrl);

        const template = urlTemplate(finalUrl);
        const details = await detector.details(probe);
        const name = uniqueName(pageName(template), names);
        const id = kebab(name);
        const screenshot = await this.evidence.screenshot(page, `discovery/screenshots/${id}.png`);
        const info: PageInfo = {
          id,
          name,
          url: finalUrl,
          template,
          depth: item.depth,
          parentUrl: item.parentUrl,
          access: opts.access === 'private' ? await this.classifyAccess(finalUrl) : 'public',
          status,
          loadMs,
          ...details,
          links: unique(probe.links.map((l) => normalizeUrl(l)).filter((l): l is string => !!l && new URL(l).origin === opts.origin)),
          externalLinks: unique(probe.links.filter((l) => /^https?:/.test(l) && new URL(l).origin !== opts.origin)),
          modalTriggers: [],
          consoleErrors: recorder.consoleErrors,
          pageErrors: recorder.pageErrors,
          failedRequests: recorder.failedRequests,
          insecureResources: [...recorder.insecure],
          apiCalls: [...recorder.api.values()],
          screenshot,
        };
        if (!probedTemplates.has(template)) {
          probedTemplates.add(template);
          const probed = await this.clickProbes(page, detector, probe, finalUrl, opts.origin);
          info.modalTriggers = probed.dialogs;
          for (const url of probed.urls) queue.add(url, item.depth + 1, finalUrl);
          info.apiCalls = [...recorder.api.values()];
        }
        result.pages.push(info);
        this.log.detail(`${String(result.pages.length + opts.alreadyVisited.length).padStart(3)}  ${info.access === 'private' ? '[private] ' : ''}${finalUrl}`);
      } catch (e) {
        result.inaccessible.push({ url: item.url, reason: errorMessage(e).split('\n')[0], parentUrl: item.parentUrl });
      } finally {
        await page.close().catch(() => undefined);
      }
    }
    result.skipped = queue.skipped;
    return result;
  }

  /**
   * Single-page apps on static hosting answer every deep link with HTTP 404 and still render the page.
   * Such a page is real only if it differs from what the site shows for a nonsense address.
   */
  private async rendersOwnContent(text: string, title: string, url: string, origin: string): Promise<boolean> {
    if (!text || NOT_FOUND.test(`${title} ${text.slice(0, 500)}`)) return false;
    const own = (t: string, u: string) => t.replaceAll(new URL(u).pathname, '').trim();
    this.unknownPage ??= (async () => {
      const nonsense = `${origin}/aata-page-that-does-not-exist`;
      const page = await this.context.newPage();
      try {
        await page.goto(nonsense, { waitUntil: 'domcontentloaded', timeout: cfg.navigationTimeoutMs });
        await settle(page);
        return own((await new ComponentDetector(page).probe()).text, nonsense);
      } finally {
        await page.close();
      }
    })();
    return own(text, url) !== (await this.unknownPage);
  }

  /** A page found while signed in is private only if a signed-out visitor is refused. */
  private async classifyAccess(url: string): Promise<'public' | 'private'> {
    const anonymous = await this.browser.newContext();
    try {
      return (await requiresLogin(await anonymous.newPage(), url)).required ? 'private' : 'public';
    } catch {
      return 'private';
    } finally {
      await anonymous.close();
    }
  }

  /** Clicks a few harmless-looking controls to find dialogs and routes that have no href. */
  private async clickProbes(page: Page, detector: ComponentDetector, probe: ProbeResult, url: string, origin: string) {
    const dialogs: ElementInfo[] = [];
    const urls: string[] = [];
    const scriptLink = (e: ProbeElement) => e.href !== undefined && (/^(#|javascript:|$)/i.test(e.href) || e.role === 'link') && !/^(https?:|\/|\.|[\w-]+[./?])/.test(e.href);
    const wanted = probe.elements.filter(
      (e) =>
        e.visible && !e.disabled && !e.submits && e.name && !isUnsafeLabel(e.name) &&
        (e.opensDialog || e.expandable || e.navigates || scriptLink(e) || (e.role === 'link' && e.href === undefined) || (!e.inForm && e.href === undefined && PROBE_WORDS.test(e.name))),
    );
    const seen = new Set<string>();
    const targets = wanted.filter((e) => !seen.has(e.name) && seen.add(e.name)).slice(0, cfg.maxClickProbesPerPage);
    const located = (await Promise.all(targets.map((e) => detector.element(e)))).filter((e): e is ElementInfo => !!e);
    const { toLocator } = await import('./locator-builder');
    for (const target of located) {
      try {
        await toLocator(page, target.locator).click({ timeout: 3_000 });
        await settle(page);
        const now = normalizeUrl(page.url()) ?? page.url();
        if (now !== url) {
          if (new URL(now).origin === origin) urls.push(now);
        } else if (await page.locator('dialog[open], [role="dialog"], [role="alertdialog"], .modal.show').filter({ visible: true }).count()) {
          dialogs.push(target);
        }
      } catch {
        // Covered, detached or slow controls are simply not probed.
      }
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: cfg.navigationTimeoutMs });
        await settle(page);
      } catch {
        break;
      }
    }
    return { dialogs, urls };
  }
}

export async function firstResponse(page: Page, url: string): Promise<Response | null> {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: cfg.navigationTimeoutMs });
  await settle(page);
  return response;
}

const unique = (xs: string[]) => [...new Set(xs)];

export function kebab(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export function pageName(template: string): string {
  const parts = template
    .replace(/\?.*$/, '')
    .split(/[/#!]+/)
    .filter(Boolean)
    .map((s) => (s === ':id' ? 'Detail' : s.replace(/\.(html?|php|aspx?|jsp)$/i, '')));
  const name = parts
    .join(' ')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join('')
    .slice(0, 50);
  if (!name || /^Index$/i.test(name)) return 'Home';
  return /^\d/.test(name) ? `Page${name}` : name;
}

function uniqueName(base: string, taken: Set<string>): string {
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
  taken.add(name);
  return name;
}
