import type { APIRequestContext } from 'playwright';
import { agentConfig } from '../../config/agent.config';
import { isFileUrl, isUnsafeLink, normalizeUrl, urlTemplate } from '../utils/url-validator';

export interface QueueItem {
  url: string;
  depth: number;
  parentUrl?: string;
}

/** Breadth-first queue with de-duplication, origin restriction and per-template limits. */
export class CrawlQueue {
  private readonly queue: QueueItem[] = [];
  private readonly seen = new Set<string>();
  private readonly templates = new Map<string, number>();
  readonly skipped: { url: string; reason: string }[] = [];

  constructor(
    private readonly origin: string,
    private readonly limits: { maxDepth: number; maxPagesPerTemplate: number },
  ) {}

  add(raw: string, depth: number, parentUrl?: string, priority = false): boolean {
    const url = normalizeUrl(raw, parentUrl);
    if (!url || this.seen.has(url) || new URL(url).origin !== this.origin) return false;
    this.seen.add(url);
    const skip = (reason: string) => {
      this.skipped.push({ url, reason });
      return false;
    };
    if (isFileUrl(url)) return skip('file download');
    if (isUnsafeLink(url)) return skip('may change data or end the session');
    if (depth > this.limits.maxDepth) return skip('beyond the crawl depth limit');
    const template = urlTemplate(url);
    const used = this.templates.get(template) ?? 0;
    if (used >= this.limits.maxPagesPerTemplate) return skip(`already covered by other ${template} pages`);
    this.templates.set(template, used + 1);
    const item = { url, depth, parentUrl };
    if (priority || /log-?in|sign-?in|register|sign-?up/i.test(url)) this.queue.unshift(item);
    else this.queue.push(item);
    return true;
  }

  markSeen(url: string): void {
    const n = normalizeUrl(url);
    if (n) this.seen.add(n);
  }

  next(): QueueItem | undefined {
    return this.queue.shift();
  }
  get pending(): number {
    return this.queue.length;
  }
}

/** URLs advertised by robots.txt sitemaps and /sitemap.xml (one level of sitemap index). */
export async function sitemapUrls(request: APIRequestContext, origin: string): Promise<string[]> {
  const get = async (url: string): Promise<string> => {
    try {
      const r = await request.get(url, { timeout: 10_000 });
      return r.ok() ? await r.text() : '';
    } catch {
      return '';
    }
  };
  const robots = await get(`${origin}/robots.txt`);
  const declared = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  const maps = [...new Set([...declared, `${origin}/sitemap.xml`])].filter((u) => URL.canParse(u) && new URL(u).origin === origin).slice(0, 5);
  const pages: string[] = [];
  const locs = (xml: string) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replaceAll('&amp;', '&'));
  for (const map of maps) {
    const xml = await get(map);
    if (/<sitemapindex/i.test(xml)) {
      for (const child of locs(xml).filter((u) => URL.canParse(u) && new URL(u).origin === origin).slice(0, 5)) pages.push(...locs(await get(child)));
    } else pages.push(...locs(xml));
  }
  return [...new Set(pages)].slice(0, agentConfig.discovery.maxSitemapUrls);
}
