export function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Status colours always come with an icon and a word, never on their own. */
export const STATUS_ICON: Record<string, string> = {
  passed: '✓', failed: '✕', blocked: '⊘', skipped: '–', error: '!', 'not-applicable': '–', pending: '…',
  Critical: '▲', High: '▲', Medium: '◆', Low: '●', Informational: 'i',
};

export const badge = (value: string) => `<span class="badge s-${esc(value.toLowerCase())}"><i aria-hidden="true">${STATUS_ICON[value] ?? '•'}</i>${esc(value)}</span>`;

export const tile = (label: string, value: string | number, note = '') =>
  `<div class="tile"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div>${note ? `<div class="muted">${esc(note)}</div>` : ''}</div>`;

/** One horizontal part-to-whole bar with a labelled legend. */
export function proportionBar(parts: { key: string; count: number }[]): string {
  const total = parts.reduce((n, p) => n + p.count, 0);
  if (!total) return '';
  const shown = parts.filter((p) => p.count > 0);
  return `<div class="bar" role="img" aria-label="${esc(shown.map((p) => `${p.count} ${p.key}`).join(', '))}">${shown
    .map((p) => `<span class="fill s-${esc(p.key.toLowerCase())}" style="flex:${p.count}" title="${esc(`${p.key}: ${p.count} of ${total}`)}"></span>`)
    .join('')}</div><div class="legend">${shown.map((p) => `<span><span class="dot s-${esc(p.key.toLowerCase())}"></span>${esc(p.key)} ${p.count}</span>`).join('')}</div>`;
}

export const factTable = (rows: [string, string][]) => `<table class="facts">${rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`).join('')}</table>`;

export const list = (items: string[], ordered = false) => (items.length ? `<${ordered ? 'ol' : 'ul'}>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>` : '<p class="muted">None</p>');

const CSS = `
:root{color-scheme:light dark;--bg:#f6f6f5;--surface:#fff;--ink:#191919;--ink2:#5c5c5c;--line:#e2e2df;--good:#0aac23;--warning:#fbb315;--serious:#f18a59;--critical:#dc3c3d;--neutral:#a3a3a0;--link:#1757ac}
@media (prefers-color-scheme:dark){:root{--bg:#111;--surface:#191919;--ink:#efefef;--ink2:#a6a6a6;--line:#333;--neutral:#6d6d6a;--link:#84b9f3}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,"Segoe UI",sans-serif;overflow-wrap:break-word}
main,header{max-width:1120px;margin:0 auto;padding:24px 20px}header{padding-bottom:0}h1{font-size:26px;margin:0}h2{font-size:19px;margin:36px 0 12px}h3{font-size:15px;margin:18px 0 6px}
a{color:var(--link)}code,pre{font:13px/1.45 ui-monospace,Consolas,monospace;overflow-wrap:anywhere}pre{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:10px;white-space:pre-wrap;max-height:360px;overflow:auto}
.muted{color:var(--ink2);font-size:13px}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(136px,1fr));gap:12px;margin:18px 0}.tile{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:12px 14px}.tile .label{color:var(--ink2);font-size:13px}.tile .value{font-size:24px;font-weight:600;white-space:nowrap}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;background:var(--surface);border:1px solid var(--line)}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}thead th{font-size:13px;color:var(--ink2)}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}.facts th{width:210px;color:var(--ink2);font-weight:500}td{overflow-wrap:anywhere}
.bar{display:flex;gap:2px;height:14px;margin-top:6px}.fill:first-child{border-radius:4px 0 0 4px}.fill:last-child{border-radius:0 4px 4px 0}.fill:only-child{border-radius:4px}.legend{display:flex;flex-wrap:wrap;gap:16px;margin-top:8px;font-size:13px}.dot{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
.fill,.dot,.badge i{background:var(--neutral)}.s-passed.fill,.s-passed.dot,.s-passed i{background:var(--good)}.s-failed.fill,.s-failed.dot,.s-failed i,.s-critical.fill,.s-critical.dot,.s-critical i{background:var(--critical)}.s-high.fill,.s-high.dot,.s-high i{background:var(--serious)}.s-blocked.fill,.s-blocked.dot,.s-blocked i,.s-medium.fill,.s-medium.dot,.s-medium i,.s-error i{background:var(--warning)}
.badge{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-size:13px;font-weight:600}.badge i{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;font:700 11px/1 system-ui;color:#111}.s-failed i,.s-critical i{color:#fff}
details{background:var(--surface);border:1px solid var(--line);border-radius:8px;margin:8px 0}summary{cursor:pointer;padding:10px 14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}summary .grow{flex:1 1 260px}details>div{padding:0 14px 14px}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.filters button{font:inherit;font-size:13px;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:4px 12px;cursor:pointer}.filters button[aria-pressed=true]{border-color:var(--ink);font-weight:600}
.notice{border-left:4px solid var(--warning);background:var(--surface);padding:10px 14px;margin:14px 0}img.shot{max-width:100%;border:1px solid var(--line);border-radius:6px}.tree ul{border-left:1px solid var(--line)}.tree li{margin:10px 0}.tag{font-size:12px;border:1px solid var(--line);border-radius:4px;padding:0 6px}[hidden]{display:none!important}`;

const FILTER_JS = `document.querySelectorAll('.filters').forEach(function(f){f.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;f.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed',String(x===b))});document.querySelectorAll('[data-status]').forEach(function(d){d.hidden=b.dataset.show!=='all'&&d.dataset.status!==b.dataset.show})})})`;

export const filters = (values: string[]) =>
  `<div class="filters" role="group" aria-label="Filter by status"><button data-show="all" aria-pressed="true">All</button>${values.map((v) => `<button data-show="${esc(v)}" aria-pressed="false">${esc(v)}</button>`).join('')}</div>`;

/** Self-contained document: inline styles and script, no network access needed. */
export function layout(title: string, body: string, subtitle = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><header><h1>${esc(title)}</h1>${subtitle ? `<p class="muted">${esc(subtitle)}</p>` : ''}</header><main>${body}</main><script>${FILTER_JS}</script></body></html>
`;
}

export function duration(ms: number): string {
  if (ms < 1_000) return `${ms} ms`;
  const s = Math.round(ms / 1_000);
  return s < 60 ? `${(ms / 1_000).toFixed(1)} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
