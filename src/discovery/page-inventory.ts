import type { Inventory, PageInfo } from '../types';

const cell = (s: string | number | undefined) => String(s ?? '').replaceAll('|', '\\|').replace(/\s+/g, ' ');

export function features(p: PageInfo): string[] {
  const f: string[] = [];
  for (const form of p.forms) f.push(`${form.kind} form`);
  if (p.selects.some((s) => s.purpose === 'sort')) f.push('sorting');
  if (p.selects.some((s) => s.purpose === 'filter')) f.push('filter');
  if (p.pagination) f.push('pagination');
  if (p.modalTriggers.length) f.push('dialog');
  if (p.tables.length) f.push('table');
  if (p.downloads.length) f.push('download');
  if (p.forms.some((x) => x.fields.some((y) => y.type === 'file'))) f.push('file upload');
  if (p.iframes.length) f.push('iframe');
  if (p.status === 404) f.push('served with HTTP 404 (single-page app)');
  if (p.apiCalls.length) f.push('API calls');
  return [...new Set(f)];
}

export function inventoryMarkdown(inv: Inventory): string {
  const c = inv.coverage;
  const lines = [
    `# Website inventory: ${inv.baseUrl}`,
    '',
    `- Generated: ${inv.generatedAt}`,
    `- Pages visited: ${c.visited} (${inv.pages.filter((p) => p.access === 'private').length} private)`,
    `- Known but not visited: ${c.queuedNotVisited}`,
    `- Limits: ${c.maxPages} pages, depth ${c.maxDepth}${c.limitReached ? ' - **page limit reached, coverage is partial**' : ''}`,
    `- Authentication: ${inv.auth.detected ? `login at ${inv.auth.loginUrl} (${inv.auth.status}${inv.auth.detail ? `: ${inv.auth.detail}` : ''})` : 'no login form found'}`,
    '',
    '## Pages',
    '',
    '| Page | URL | Access | Status | Load ms | Functionality |',
    '|---|---|---|---|---|---|',
    ...inv.pages.map((p) => `| ${cell(p.name)} | ${cell(p.url)} | ${p.access} | ${p.status} | ${p.loadMs} | ${cell(features(p).join(', ') || 'content')} |`),
  ];
  for (const p of inv.pages.filter((x) => x.forms.length)) {
    lines.push('', `### Forms on ${p.name}`, '');
    for (const f of p.forms) {
      lines.push(`- **${cell(f.name)}** (${f.kind}, ${f.method.toUpperCase()}): ${f.fields.map((x) => `${cell(x.name)} [${x.type}${x.required ? ', required' : ''}]`).join('; ')}`);
    }
  }
  if (inv.inaccessible.length) {
    lines.push('', '## Pages that could not be read', '', '| URL | Reason | Linked from |', '|---|---|---|');
    lines.push(...inv.inaccessible.map((p) => `| ${cell(p.url)} | ${cell(p.reason)} | ${cell(p.parentUrl)} |`));
  }
  if (inv.skipped.length) {
    lines.push('', '## Links deliberately not followed', '', '| URL | Reason |', '|---|---|');
    lines.push(...inv.skipped.slice(0, 200).map((p) => `| ${cell(p.url)} | ${cell(p.reason)} |`));
  }
  return lines.join('\n') + '\n';
}
