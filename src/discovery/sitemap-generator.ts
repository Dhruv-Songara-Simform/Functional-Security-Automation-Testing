import { esc, layout } from '../reporting/templates/layout';
import type { Inventory, PageInfo } from '../types';
import { features } from './page-inventory';

/** Offline HTML tree of the discovered pages, nested by the page that first linked to each. */
export function siteMapHtml(inv: Inventory): string {
  const byUrl = new Map(inv.pages.map((p) => [p.url, p]));
  const children = new Map<string, PageInfo[]>();
  const roots: PageInfo[] = [];
  for (const p of inv.pages) {
    if (p.parentUrl && p.parentUrl !== p.url && byUrl.has(p.parentUrl)) children.set(p.parentUrl, [...(children.get(p.parentUrl) ?? []), p]);
    else roots.push(p);
  }
  const drawn = new Set<string>();
  const node = (p: PageInfo): string => {
    if (drawn.has(p.url)) return '';
    drawn.add(p.url);
    const kids = (children.get(p.url) ?? []).map(node).join('');
    const shot = p.screenshot ? ` <a href="${esc(p.screenshot.replace(/^discovery\//, ''))}">screenshot</a>` : '';
    return `<li><strong>${esc(p.name)}</strong>${p.access === 'private' ? ' <span class="tag">private</span>' : ''} <code>${esc(p.url)}</code>${shot}
      <div class="muted">${esc(features(p).join(', ') || 'content')} &middot; ${p.links.length} internal links</div>${kids ? `<ul>${kids}</ul>` : ''}</li>`;
  };
  return layout(`Site map: ${inv.baseUrl}`, `<ul class="tree">${roots.map(node).join('')}${inv.pages.map(node).join('')}</ul>`, `${inv.pages.length} pages discovered`);
}
