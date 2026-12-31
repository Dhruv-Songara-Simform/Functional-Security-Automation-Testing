// Writes report.html (one file, no network needed), test-cases.xlsx and analysis/assessment.json.
// Every number comes from the result files. Nothing in the report is counted by hand.
import fs from 'node:fs';
import path from 'node:path';
import writeXlsx from 'write-excel-file/node';
import { fail, readJson, redact, writeJson, ROOT } from '../../test-website/scripts/lib.mjs';
import { caseProblems } from '../../playwright-script-generation/scripts/tests.mjs';
import { SEVERITIES } from '../../security-testing/scripts/run-checks.mjs';

const OWASP = ['A01 Broken Access Control', 'A02 Security Misconfiguration', 'A03 Software Supply Chain Failures', 'A04 Cryptographic Failures', 'A05 Injection', 'A06 Insecure Design', 'A07 Authentication Failures', 'A08 Software or Data Integrity Failures', 'A09 Security Logging and Alerting Failures', 'A10 Mishandling of Exceptional Conditions'];
const CAUSES = ['application-defect', 'automation-defect', 'environment', 'unknown'];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const severe = (i) => ['Critical', 'High'].includes(i.severity);

function collect(run) {
  const inventory = readJson(run, 'discovery/inventory.json');
  const cases = readJson(run, 'test-cases/test-cases.json', []);
  if (cases.length) {
    const problems = caseProblems(run);
    if (problems.length) fail(`test-cases.json is not valid:\n- ${problems.join('\n- ')}`);
  }
  const functional = readJson(run, 'results/functional.json');
  const failures = readJson(run, 'analysis/failures.json', []);
  const exploratory = readJson(run, 'analysis/exploratory.json', []);
  const scope = readJson(run, 'security/scope.json');
  const security = readJson(run, 'security/results.json');
  const reviews = readJson(run, 'security/reviews.json', []);

  const rows = cases.map((c) => {
    const r = functional?.results[c.id];
    const status = c.automation === 'automated' ? (r?.status ?? 'not run') : c.automation === 'blocked' ? 'blocked' : 'not run';
    return { ...c, status, result: c.automation === 'automated' ? r : undefined, analysis: failures.find((f) => f.cases?.includes(c.id)) };
  });

  const issues = [];
  for (const f of failures) {
    const own = rows.filter((r) => f.cases?.includes(r.id) && r.status === 'failed');
    if (!CAUSES.includes(f.cause)) fail(`analysis/failures.json: "cause" must be one of ${CAUSES.join(', ')}`);
    if (f.cause !== 'application-defect' || !own.length) continue;
    if (!SEVERITIES.includes(f.severity)) fail(`analysis/failures.json: "${f.title}" has no valid severity`);
    if (!['confirmed', 'suspected'].includes(f.confidence)) fail(`analysis/failures.json: "${f.title}" has no valid confidence`);
    issues.push({ kind: 'Functional', title: f.title, severity: f.severity, confidence: f.confidence, where: f.url ?? own[0].page, impact: f.impact, evidence: f.explanation, steps: f.steps ?? own[0].steps, expected: own[0].expected, actual: f.actual, fix: f.fix, sources: own.map((r) => r.id), files: f.files ?? own.flatMap((r) => r.result?.evidence ?? []), critical: own.some((r) => r.priority === 'P1') });
  }
  for (const s of exploratory) {
    for (const i of s.issues ?? []) {
      if (!SEVERITIES.includes(i.severity) || !['confirmed', 'suspected'].includes(i.confidence)) fail(`analysis/exploratory.json: "${i.title}" needs a valid severity and confidence`);
      if (i.followUpCase && issues.some((x) => x.sources.includes(i.followUpCase))) continue; // already reported by its test
      issues.push({ kind: 'Functional', title: i.title, severity: i.severity, confidence: i.confidence, where: i.url, impact: i.impact, evidence: i.evidence, steps: i.steps, expected: i.expected, actual: i.actual, fix: i.fix, sources: [s.id], files: i.files ?? [] });
    }
  }
  const dismissed = [];
  const addSecurity = (id, f, extra) => {
    const review = reviews.find((r) => r.id === id && r.title === f.title);
    if (['false-positive', 'duplicate'].includes(review?.decision)) {
      if (!review.reason) fail(`security/reviews.json: ${id} needs a reason`);
      return void dismissed.push({ id, title: f.title, decision: review.decision, reason: review.reason });
    }
    // The same weakness on several pages is one issue.
    const same = issues.find((i) => i.kind === 'Security' && i.title === f.title && i.severity === f.severity);
    if (same) {
      same.sources = [...new Set([...same.sources, id])];
      same.where = [...new Set([...same.where.split('\n'), ...f.url.split('\n')])].join('\n');
      return;
    }
    const confidence = review?.decision === 'confirmed' ? 'confirmed' : f.confidence;
    issues.push({ kind: 'Security', title: f.title, severity: f.severity, confidence, where: f.url, impact: f.impact, evidence: f.evidence, steps: f.steps, fix: f.fix, sources: [id], files: [], ...extra });
  };
  for (const c of security?.checks ?? []) for (const f of c.findings) addSecurity(c.id, f, { owasp: c.owasp, cwe: f.cwe, expected: c.expected });
  for (const a of security?.zap?.alerts ?? []) {
    if (a.severity === 'Informational') continue; // listed below the checks, but not an issue
    addSecurity(a.rule, { title: a.title, severity: a.severity, confidence: 'suspected', url: a.urls.slice(0, 10).join('\n'), impact: a.description, evidence: `${a.evidence || `ZAP rule ${a.rule}, ZAP confidence ${a.zapConfidence}`}${a.earlier ? '\nZAP raised this in an earlier run and does not repeat alerts. Check whether it still exists.' : ''}`, fix: a.fix }, { cwe: a.cwe > 0 ? `CWE-${a.cwe}` : undefined });
  }
  const found = [...(security?.checks ?? []).flatMap((c) => c.findings.map((f) => `${c.id}|${f.title}`)), ...(security?.zap?.alerts ?? []).map((a) => `${a.rule}|${a.title}`)];
  for (const r of reviews) if (!found.includes(`${r.id}|${r.title}`)) console.error(`Warning: security/reviews.json: no finding has the id ${r.id} and the title "${r.title}"`);
  issues.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.confidence.localeCompare(b.confidence));
  issues.forEach((i, k) => (i.id = `ISSUE-${String(k + 1).padStart(3, '0')}`));
  return { info: run.info, ref: run.ref, inventory, rows, functional, failures, exploratory, scope, security, issues, dismissed, imported: readJson(run, 'input/user-test-cases.json', []) };
}

/** Rules from top to bottom: Not ready, Inconclusive, Ready with conditions, Ready. */
function judge(d) {
  const { rows, issues, inventory, security, scope } = d;
  const automated = rows.filter((r) => r.automation === 'automated');
  const ran = automated.filter((r) => ['passed', 'flaky', 'failed'].includes(r.status));
  const confirmed = (i) => i.confidence === 'confirmed';
  const blockers = issues.filter((i) => confirmed(i) && (severe(i) || i.critical)).map((i) => `${i.id}: ${i.title} (${i.severity}, confirmed${severe(i) ? '' : ', in an important function'})`);
  const open = rows.filter((r) => r.status === 'failed' && r.analysis?.cause !== 'application-defect');
  const unclearP1 = open.filter((r) => r.priority === 'P1');
  const approved = scope && scope.mode !== 'none';

  const unknown = [];
  if (!inventory?.pages?.length) unknown.push('The website could not be explored');
  if (!ran.length) unknown.push('No functional test was executed');
  else if (ran.length / automated.length < 0.9) unknown.push(`Only ${ran.length} of ${automated.length} automated tests ran`);
  if (inventory?.login?.detected && inventory.login.status !== 'signed-in') unknown.push(`The website has a login, but its signed-in area was not tested: ${inventory.login.detail ?? 'no sign-in'}`);
  if (unclearP1.length) unknown.push(`Important tests failed for a reason that is not clearly the website: ${unclearP1.map((r) => r.id).join(', ')}`);

  const checks = security?.checks ?? [];
  const errors = checks.filter((c) => c.status === 'error');
  const blockedP1 = rows.filter((r) => r.status !== 'passed' && r.automation !== 'automated' && r.priority === 'P1');
  const conditions = [
    ...issues.filter((i) => severe(i) || i.severity === 'Medium').map((i) => `${i.id}: ${i.title} (${i.severity}, ${i.confidence})`),
    ...(blockedP1.length ? [`${n(blockedP1.length, 'important test')} could not run: ${[...new Set(blockedP1.map((r) => r.reason))].join('; ')}`] : []),
    ...(open.length && !unclearP1.length ? [`${n(open.length, 'failed test')} need review, because the website is probably not the cause`] : []),
    ...(rows.some((r) => r.status === 'flaky') ? [`${n(rows.filter((r) => r.status === 'flaky').length, 'test')} passed only when repeated`] : []),
    ...(errors.length ? [`${n(errors.length, 'security check')} ended without a conclusion`] : []),
    ...(approved && !checks.length ? ['Security testing was approved but did not run'] : []),
  ];
  const limitations = [
    ...unknown,
    ...conditions.filter((c) => !c.startsWith('ISSUE-')),
    ...(approved ? [] : ['Security was not tested, because no permission was given. The verdict says nothing about security']),
    ...(scope?.mode === 'passive' ? ['Only passive security checks were approved, so injection and access tests did not run'] : []),
    ...checks.filter((c) => c.status === 'blocked').map((c) => `Security check not run: ${c.title} (${c.detail})`),
    ...(security?.zap?.status === 'error' ? [`OWASP ZAP did not finish: ${security.zap.detail}`] : []),
    ...(inventory?.gaps ?? []).map((g) => `Not explored: ${g}`),
    'Tests ran in Chromium only. Load, performance under traffic and source code were not tested. A security check without a finding is not a proof of security',
  ];
  const [verdict, reasons] = blockers.length ? ['Not ready', blockers] : unknown.length ? ['Inconclusive', unknown] : conditions.length ? ['Ready with conditions', conditions] : ['Ready', ['No rule for a worse verdict applied']];
  return { verdict, reasons, limitations: [...new Set(limitations)] };
}

const CAUSE_TEXT = { 'application-defect': 'Website', 'automation-defect': 'Test script', environment: 'Environment', unknown: 'Unknown' };
const ICON = { passed: '✓', failed: '✕', flaky: '~', blocked: '⊘', skipped: '–', 'not run': '…', error: '!', 'not-applicable': '–', Critical: '▲', High: '▲', Medium: '◆', Low: '●', Informational: 'i' };
const badge = (v) => `<span class="badge s-${esc(v.toLowerCase().replaceAll(' ', '-'))}"><i aria-hidden="true">${ICON[v] ?? '•'}</i>${esc(v)}</span>`;
const list = (items, tag = 'ul') => (items?.length ? `<${tag}>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}>` : '');
const table = (heads, rows, attr = () => '') => `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr${attr(i)}>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const fact = (label, html) => (html ? `<dt>${esc(label)}</dt><dd>${html}</dd>` : '');
const text = (v) => (v ? esc(v).replaceAll('\n', '<br>') : '');
const kpi = (label, value, cls = '', note = '') => `<div class="kpi ${cls}"><div class="kpi-l">${esc(label)}</div><div class="kpi-v">${esc(value)}</div>${note ? `<div class="kpi-n">${esc(note)}</div>` : ''}</div>`;
const legend = (segs) => `<ul class="legend">${segs.filter((s) => s.value > 0).map((s) => `<li><span class="sw" style="background:${s.color}"></span>${esc(s.label)}<b>${s.value}</b></li>`).join('')}</ul>`;
/** A computed SVG ring. Each slice carries a title, and the legend repeats label and value, so colour is never the only cue. */
function donutSvg(segs) {
  const data = segs.filter((s) => s.value > 0);
  const total = data.reduce((t, s) => t + s.value, 0);
  if (!total) return '<p class="muted">No data.</p>';
  const r = 54, cx = 70, cy = 70, C = 2 * Math.PI * r, gap = data.length > 1 ? 3 : 0;
  let acc = 0;
  const arcs = data.map((s) => {
    const len = (s.value / total) * C, dash = Math.max(len - gap, 0.6);
    const el = `<circle r="${r}" cx="${cx}" cy="${cy}" fill="none" stroke="${s.color}" stroke-width="20" stroke-dasharray="${dash.toFixed(2)} ${(C - dash).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"><title>${esc(s.label)}: ${s.value} (${Math.round((s.value / total) * 100)}%)</title></circle>`;
    acc += len; return el;
  }).join('');
  return `<svg class="donut" viewBox="0 0 140 140" role="img" aria-label="Distribution, ${total} total"><g transform="rotate(-90 ${cx} ${cy})">${arcs}</g><text x="${cx}" y="${cy - 1}" class="donut-num">${total}</text><text x="${cx}" y="${cy + 16}" class="donut-cap">total</text></svg>`;
}
/** Proportional horizontal bars built from divs: robust offline, prints cleanly, no charting library. */
function barsDiv(rows, max) {
  const m = max || Math.max(1, ...rows.map((r) => r.total));
  return `<div class="bars">${rows.map((r) => `<div class="barrow"><span class="barlab" title="${esc(r.label)}">${esc(r.label)}</span><span class="bartrack">${r.segs.filter((s) => s.value > 0).map((s) => `<span class="barseg${s.sus ? ' sus' : ''}" style="width:${((s.value / m) * 100).toFixed(2)}%;background-color:${s.color}" title="${esc(s.label || '')}: ${s.value}"></span>`).join('')}</span><span class="barval">${r.total}</span></div>`).join('')}</div>`;
}

/** Pictures are part of the file, so that the report can be sent as one file. */
function pictures(run, files, budget) {
  return [...new Set(files)].filter((f) => /\.(png|jpe?g)$/i.test(f)).slice(0, 2).map((f) => {
    const file = path.resolve(run.dir, f);
    if (!file.startsWith(run.dir + path.sep) || !fs.existsSync(file)) return '';
    const size = fs.statSync(file).size;
    if (size > budget.left) return `<p class="muted">Screenshot: ${esc(f)}</p>`;
    budget.left -= size;
    return `<figure><img alt="Screenshot of the problem" src="data:image/${/png$/i.test(f) ? 'png' : 'jpeg'};base64,${fs.readFileSync(file).toString('base64')}"><figcaption>${esc(f)}</figcaption></figure>`;
  }).join('');
}

const CSS = `:root{color-scheme:light dark;--bg:#eef0f3;--card:#fff;--ink:#1a1d21;--soft:#616a75;--line:#e2e5ea;--good:#1a9e4b;--warn:#e8922b;--high:#ef7a45;--bad:#d7342f;--crit:#9a1420;--calm:#3b82c4;--low:#dba800;--none:#9aa1ab;--none2:#c4c9d0;--link:#1667c2;--accent:#2563a8;--shadow:0 1px 2px rgba(16,24,40,.06),0 1px 3px rgba(16,24,40,.09)}
@media (prefers-color-scheme:dark){:root{--bg:#0f1216;--card:#171b21;--ink:#e8eaed;--soft:#9aa3af;--line:#283039;--none2:#3a424d;--link:#6fb0f0;--accent:#6fb0f0;--shadow:0 1px 2px rgba(0,0,0,.4)}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14.5px/1.55 system-ui,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;overflow-wrap:break-word}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
.shell{display:grid;grid-template-columns:250px minmax(0,1fr);max-width:1440px;margin:0 auto}
.side{position:sticky;top:0;align-self:start;height:100vh;overflow:auto;padding:22px 16px;border-right:1px solid var(--line);background:var(--card)}
.side h1{font-size:15px;margin:0 0 2px}.side .u{font-size:12px;color:var(--soft);word-break:break-all;margin-bottom:18px}
.side nav{display:flex;flex-direction:column;gap:2px}
.side nav a{padding:7px 10px;border-radius:7px;color:var(--soft);font-size:13px;display:flex;gap:8px;align-items:center}
.side nav a.on,.side nav a:hover{background:color-mix(in srgb,var(--accent) 13%,transparent);color:var(--ink);text-decoration:none}
.side nav a b{margin-left:auto;font-size:11px;font-weight:700;color:var(--soft)}
main{padding:26px 32px;min-width:0}
section{scroll-margin-top:14px}h2{font-size:19px;margin:34px 0 14px;padding-bottom:9px;border-bottom:1px solid var(--line)}section:first-child h2{margin-top:2px}h3{font-size:14.5px;margin:22px 0 9px}
p{max-width:86ch}.muted,small,figcaption{color:var(--soft);font-size:12.5px}
.verdict{display:flex;gap:18px;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-left:6px solid var(--none);border-radius:12px;padding:18px 22px;box-shadow:var(--shadow)}
.verdict .vbig{font-size:23px;font-weight:800;letter-spacing:-.01em;white-space:nowrap}.verdict ul{margin:4px 0 0;padding-left:18px}.verdict li{margin:2px 0}.verdict strong{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--soft)}
.v-not-ready{border-left-color:var(--bad)}.v-not-ready .vbig{color:var(--bad)}.v-inconclusive,.v-ready-with-conditions{border-left-color:var(--warn)}.v-inconclusive .vbig,.v-ready-with-conditions .vbig{color:var(--warn)}.v-ready{border-left-color:var(--good)}.v-ready .vbig{color:var(--good)}
.meta{display:flex;flex-wrap:wrap;gap:10px 28px;margin:16px 0 2px;font-size:13px}.meta div{display:flex;flex-direction:column}.meta span{color:var(--soft);font-size:11px;text-transform:uppercase;letter-spacing:.04em}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(134px,1fr));gap:12px;margin:18px 0}
.kpi{background:var(--card);border:1px solid var(--line);border-top:3px solid var(--none);border-radius:10px;padding:12px 15px;box-shadow:var(--shadow)}
.kpi-l{font-size:12px;color:var(--soft)}.kpi-v{font-size:27px;font-weight:750;line-height:1.12;margin-top:3px}.kpi-n{font-size:11px;color:var(--soft);margin-top:2px}
.kpi.good{border-top-color:var(--good)}.kpi.bad{border-top-color:var(--bad)}.kpi.warn{border-top-color:var(--warn)}.kpi.grey{border-top-color:var(--none)}.kpi.crit{border-top-color:var(--crit)}.kpi.info{border-top-color:var(--calm)}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:16px;margin:14px 0}
.chart{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;box-shadow:var(--shadow)}.chart h3{margin:0 0 13px}
.donutwrap{display:flex;gap:18px;align-items:center;flex-wrap:wrap}svg.donut{width:140px;height:140px;flex:none}
.donut-num{font-size:30px;font-weight:750;fill:var(--ink);text-anchor:middle}.donut-cap{font-size:11px;fill:var(--soft);text-anchor:middle;text-transform:uppercase;letter-spacing:.05em}
ul.legend{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:13px;min-width:130px}ul.legend li{display:flex;align-items:center;gap:8px;text-transform:capitalize}ul.legend b{margin-left:auto;font-variant-numeric:tabular-nums}.sw{width:11px;height:11px;border-radius:3px;flex:none}
.bars{display:flex;flex-direction:column;gap:9px}.barrow{display:grid;grid-template-columns:130px 1fr 34px;gap:10px;align-items:center;font-size:12.5px}
.barlab{color:var(--soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bartrack{display:flex;height:16px;background:color-mix(in srgb,var(--ink) 7%,transparent);border-radius:4px;overflow:hidden;gap:2px}.barseg{height:100%;min-width:2px;border-radius:2px}.barseg.sus{background-image:repeating-linear-gradient(45deg,rgba(255,255,255,.62) 0 3px,transparent 3px 6px)}
.barval{text-align:right;font-variant-numeric:tabular-nums;color:var(--soft)}.chart .cap{font-size:11.5px;color:var(--soft);margin-top:11px}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--card);box-shadow:var(--shadow);margin:8px 0}table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:break-word}td{min-width:64px}td:first-child{white-space:nowrap}thead th{font-size:12px;color:var(--soft);white-space:nowrap;background:color-mix(in srgb,var(--ink) 3%,transparent)}tbody tr:last-child td{border-bottom:0}tbody tr:hover{background:color-mix(in srgb,var(--accent) 5%,transparent)}
.badge{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-size:12.5px;font-weight:650;text-transform:capitalize}.badge i{display:inline-grid;place-items:center;width:17px;height:17px;border-radius:50%;background:var(--none);color:#fff;font:700 10px/1 system-ui;flex:none}
.s-passed i{background:var(--good)}.s-failed i{background:var(--bad)}.s-critical i{background:var(--crit)}.s-high i{background:var(--high)}.s-medium i{background:var(--warn)}.s-low i{background:var(--low);color:#3a2d00}.s-blocked i,.s-flaky i,.s-error i{background:var(--warn)}.s-skipped i,.s-not-run i,.s-informational i,.s-not-applicable i{background:var(--none)}
details{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:8px 0;box-shadow:var(--shadow)}details[open]{border-color:color-mix(in srgb,var(--accent) 32%,var(--line))}
summary{cursor:pointer;padding:12px 15px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;list-style:none}summary::-webkit-details-marker{display:none}summary .grow{flex:1 1 240px;font-weight:650}details>div{padding:0 16px 15px}
dl{display:grid;grid-template-columns:155px minmax(0,1fr);gap:8px 16px;margin:6px 0 0}dt{color:var(--soft);font-size:13px}dd{margin:0}dd ol,dd ul{margin:0;padding-left:18px}
pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.45 ui-monospace,Consolas,monospace;background:color-mix(in srgb,var(--ink) 4%,transparent);padding:10px;border-radius:6px;max-height:320px;overflow:auto}figure{margin:12px 0 0}img{max-width:100%;border:1px solid var(--line);border-radius:6px}
.controls{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0;align-items:center}.controls input[type=search]{flex:1 1 220px;min-width:160px;font:inherit;font-size:13px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
.filter{display:flex;flex-wrap:wrap;gap:6px}.filter button{font:inherit;font-size:12.5px;color:var(--soft);background:var(--card);border:1px solid var(--line);border-radius:16px;padding:5px 12px;cursor:pointer;text-transform:capitalize}.filter button[aria-pressed=true]{border-color:var(--accent);color:var(--ink);background:color-mix(in srgb,var(--accent) 11%,transparent);font-weight:650}
.lnk{background:none;border:0;color:var(--link);font:inherit;font-size:12.5px;cursor:pointer;padding:0}.lnk:hover{text-decoration:underline}[hidden]{display:none!important}
#top{position:fixed;right:22px;bottom:22px;width:42px;height:42px;border-radius:50%;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:18px;cursor:pointer;box-shadow:var(--shadow);opacity:0;pointer-events:none;transition:opacity .2s}#top.show{opacity:1;pointer-events:auto}
@media(max-width:900px){.shell{grid-template-columns:1fr}.side{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line)}.side nav{flex-direction:row;flex-wrap:wrap}.side nav a b{display:none}main{padding:18px 16px}.barrow{grid-template-columns:92px 1fr 30px}}
@media(max-width:560px){dl{grid-template-columns:1fr;gap:3px}dd{margin-bottom:8px}.meta{gap:9px 16px}}
@media print{body{background:#fff}.side,#top,.controls{display:none}.shell{display:block}main{max-width:none;padding:0}details,tr,.verdict,.chart,.kpi{break-inside:avoid}details>div{display:block!important}details:not([open]) ::-webkit-details-marker{display:none}pre{max-height:none}.scroll{overflow:visible}}`;
const JS = `(()=>{const qa=(s,r=document)=>[...r.querySelectorAll(s)],q=(s,r=document)=>r.querySelector(s);
const links=qa('.side nav a[href^="#"]'),map={};links.forEach(a=>map[a.getAttribute('href').slice(1)]=a);
if('IntersectionObserver'in window){const io=new IntersectionObserver(es=>{es.forEach(e=>{if(e.isIntersecting){links.forEach(l=>l.classList.remove('on'));const a=map[e.target.id];if(a)a.classList.add('on');}});},{rootMargin:'-18% 0px -72% 0px'});qa('main section[id]').forEach(s=>io.observe(s));}
const box=q('#cases');if(box){const search=q('#q'),btns=qa('.filter [data-s]');let flt='all';const apply=()=>{const t=(search&&search.value||'').toLowerCase();qa('#cases tbody tr').forEach(r=>{const okS=flt==='all'||r.dataset.s===flt,okT=!t||r.textContent.toLowerCase().includes(t);r.hidden=!(okS&&okT);});};btns.forEach(b=>b.addEventListener('click',()=>{btns.forEach(x=>x.setAttribute('aria-pressed',String(x===b)));flt=b.dataset.s;apply();}));if(search)search.addEventListener('input',apply);}
qa('[data-toggle]').forEach(b=>b.addEventListener('click',()=>{const open=b.dataset.toggle==='open';qa(b.dataset.target).forEach(x=>{x.open=open;});}));
const top=q('#top');if(top){addEventListener('scroll',()=>top.classList.toggle('show',scrollY>500),{passive:true});top.addEventListener('click',()=>scrollTo({top:0,behavior:'smooth'}));}
addEventListener('beforeprint',()=>qa('details').forEach(d=>{d.open=true;}));})()`;

function html(run, d, a) {
  const { info, inventory, rows, issues, security, scope, exploratory } = d;
  const budget = { left: 12_000_000 };
  const count = (s, of = rows) => of.filter((r) => r.status === s).length;
  const features = [...new Set(rows.map((r) => r.feature))];
  const statuses = ['passed', 'failed', 'flaky', 'blocked', 'skipped', 'not run'];
  const checks = security?.checks ?? [];
  const secTested = !!scope && scope.mode !== 'none';
  const userRows = rows.filter((r) => r.source === 'user');
  const funcIssues = issues.filter((i) => i.kind === 'Functional');
  const secIssues = issues.filter((i) => i.kind === 'Security');
  const a11yRows = rows.filter((r) => r.type === 'accessibility');
  const blocked = count('blocked');
  const skippedNotRun = count('skipped') + count('not run');
  const SC = { passed: 'var(--good)', failed: 'var(--bad)', flaky: 'var(--warn)', blocked: 'var(--high)', skipped: 'var(--none)', 'not run': 'var(--none2)' };
  const VC = { Critical: 'var(--crit)', High: 'var(--bad)', Medium: 'var(--warn)', Low: 'var(--low)', Informational: 'var(--none)' };

  const issueCard = (i) => `<details id="${i.id}"${severe(i) ? ' open' : ''}><summary>${badge(i.severity)}<span class="grow">${esc(i.id)} · ${esc(i.title)}</span><small>${esc(i.kind)} · ${esc(i.confidence)}</small></summary><div><dl>${fact('Where', text(i.where))}${fact('Impact', text(i.impact))}${fact('Steps to reproduce', list(i.steps, 'ol'))}${fact('Expected', text(i.expected))}${fact('Actual', text(i.actual))}${fact('Evidence', i.evidence ? `<pre>${esc(i.evidence)}</pre>` : '')}${fact('Recommended fix', text(i.fix))}${fact('Reference', esc([i.owasp, i.cwe].filter(Boolean).join(' · ')))}${fact('Found by', esc(i.sources.join(', ')))}</dl>${pictures(run, i.files, budget)}</div></details>`;
  const caseTable = (lst) => table(['Case', 'Function', 'Test', 'Type', 'Priority', 'Source', 'Result', 'Detail'], lst.map((r) => [
    esc(r.id), esc(r.feature), `<b>${esc(r.title)}</b><br><small>Expected: ${esc(r.expected)}${r.note ? `<br>Note: ${esc(r.note)}` : ''}</small>`, esc(r.type), esc(r.priority), esc(r.source), badge(r.status),
    text(r.status === 'failed' ? `${r.analysis ? `${CAUSE_TEXT[r.analysis.cause]}: ${r.analysis.title}` : 'Not analysed'}` : r.reason ?? (['flaky', 'skipped'].includes(r.status) ? r.result?.error?.split('\n')[0] : '')),
  ]), (i) => ` data-s="${esc(lst[i].status)}"`);
  const sevRowsOf = (list) => SEVERITIES.filter((s) => list.some((i) => i.severity === s)).map((s) => {
    const c = list.filter((i) => i.severity === s && i.confidence === 'confirmed').length;
    const u = list.filter((i) => i.severity === s && i.confidence === 'suspected').length;
    return { label: s, total: c + u, segs: [{ label: `${s} confirmed`, value: c, color: VC[s] }, { label: `${s} suspected`, value: u, color: VC[s], sus: true }] };
  });
  const toggles = (sel) => `<div class="controls"><button class="lnk" data-toggle="open" data-target="${sel} details">Expand all</button><button class="lnk" data-toggle="close" data-target="${sel} details">Collapse all</button></div>`;

  const execSegs = statuses.map((s) => ({ label: s, value: count(s), color: SC[s] }));
  const moduleRows = features.map((f) => { const own = rows.filter((r) => r.feature === f); return { label: f, total: own.length, segs: statuses.map((s) => ({ label: s, value: own.filter((r) => r.status === s).length, color: SC[s] })) }; });
  const owRows = OWASP.map((o) => { const own = checks.filter((c) => c.owasp.startsWith(o.slice(0, 3))); const seg = (s, col) => ({ label: `${o} — ${s}`, value: own.filter((c) => c.status === s).length, color: col }); return { label: o.slice(0, 3), total: own.length, segs: [seg('passed', 'var(--good)'), seg('failed', 'var(--bad)'), seg('blocked', 'var(--warn)'), { label: `${o} — other`, value: own.filter((c) => !['passed', 'failed', 'blocked'].includes(c.status)).length, color: 'var(--none)' }] }; });

  const S = [];
  const add = (id, label, meta, inner) => inner && S.push({ id, label, meta, inner });

  add('summary', 'Executive summary', '', `
<div class="verdict v-${a.verdict.toLowerCase().replaceAll(' ', '-')}"><div class="vbig">${esc(a.verdict)}</div><div><strong>Why</strong>${list(a.reasons.slice(0, 8))}${a.reasons.length > 8 ? `<p class="muted">And ${a.reasons.length - 8} more — see Final assessment.</p>` : ''}</div></div>
<div class="meta"><div><span>Website</span>${esc(new URL(info.url).host)}</div><div><span>Target URL</span>${esc(info.url)}</div><div><span>Environment</span>${esc(info.environment)}</div><div><span>Executed</span>${esc(info.createdAt.slice(0, 16).replace('T', ' '))} UTC</div><div><span>Run</span>${esc(d.ref)}</div></div>
<div class="kpis">${kpi('Total cases', rows.length, '', 'functional')}${kpi('Passed', count('passed'), 'good')}${kpi('Failed', count('failed'), count('failed') ? 'bad' : '')}${kpi('Blocked', blocked, blocked ? 'warn' : '')}${kpi('Skipped / not run', skippedNotRun, 'grey')}${kpi('Flaky', count('flaky'), count('flaky') ? 'warn' : '')}${kpi('Functional issues', funcIssues.length, funcIssues.length ? 'bad' : '')}${kpi('Security findings', secTested ? secIssues.length : '—', secTested && secIssues.length ? 'crit' : 'info')}</div>
<div class="charts"><div class="chart"><h3>Test execution</h3><div class="donutwrap">${donutSvg(execSegs)}${legend(execSegs)}</div></div>${issues.length ? `<div class="chart"><h3>Issues by severity</h3>${barsDiv(sevRowsOf(issues))}<div class="cap">Solid = confirmed · hatched = suspected</div></div>` : ''}</div>`);

  add('functional', 'Functional testing', `${count('failed')}`, `
<div class="charts"><div class="chart"><h3>Results by module</h3>${barsDiv(moduleRows)}<div class="cap">Green passed · red failed · amber flaky · orange blocked · grey not executed</div></div></div>
<h3>By function</h3>${table(['Function', 'Cases', 'Passed', 'Failed', 'Passed on repeat', 'Blocked, skipped or not run'], features.map((f) => { const own = rows.filter((r) => r.feature === f); const [p, x, k] = ['passed', 'failed', 'flaky'].map((s) => count(s, own)); return [esc(f), own.length, p, x, k, own.length - p - x - k]; }))}
${userRows.length ? `<h3>Your test cases</h3>${table(['Your reference', 'Case', 'Test', 'Result', 'Remark'], userRows.map((r) => [esc(reference(d, r)), esc(r.id), esc(r.title), badge(r.status), text([r.reason, r.analysis?.title, r.note].filter(Boolean).join('\n'))]))}` : ''}`);

  add('cases', 'All test cases', `${rows.length}`, `
<div class="controls"><input id="q" type="search" placeholder="Search test cases…" aria-label="Search test cases"><div class="filter" role="group" aria-label="Filter by result"><button data-s="all" aria-pressed="true">All ${rows.length}</button>${statuses.filter((s) => count(s)).map((s) => `<button data-s="${s}" aria-pressed="false">${s} ${count(s)}</button>`).join('')}</div></div>
<div id="cases">${caseTable(rows)}</div>`);

  add('failures', 'Failed cases & analysis', count('failed') ? `${count('failed')}` : '', (count('failed') || d.failures.length || funcIssues.length)
    ? `${d.failures.length ? `<h3>Failure analysis</h3>${table(['Cause', 'Finding', 'Cases', 'Explanation', 'Suggested fix'], d.failures.map((f) => [esc(CAUSE_TEXT[f.cause]), esc(f.title), esc(f.cases.join(', ')), text(f.explanation), text(f.fix)]))}` : ''}${funcIssues.length ? `<h3>Functional issues</h3>${toggles('#func-issues')}<div id="func-issues">${funcIssues.map(issueCard).join('')}</div>` : ''}`
    : '<p>No functional test failed in this run.</p>');

  add('security', 'Security testing', secTested ? `${secIssues.length}` : '', secTested
    ? `<p class="muted">Mode: ${esc(scope.mode)} · Hosts: ${esc(scope.hosts.join(', '))}${scope.excludedPaths.length ? ` · Excluded: ${esc(scope.excludedPaths.join(', '))}` : ''} · Authorised by ${esc(scope.authorizedBy)} on ${esc(scope.recordedAt.slice(0, 10))}.</p>
<div class="kpis">${kpi('Security checks', checks.length, 'info')}${kpi('Passed', count('passed', checks), 'good')}${kpi('Failed', count('failed', checks), count('failed', checks) ? 'bad' : '')}${kpi('Blocked', count('blocked', checks), count('blocked', checks) ? 'warn' : '')}${kpi('Confirmed findings', secIssues.filter((i) => i.confidence === 'confirmed').length, 'crit')}${kpi('Suspected findings', secIssues.filter((i) => i.confidence === 'suspected').length, 'warn')}</div>
<div class="charts">${secIssues.length ? `<div class="chart"><h3>Findings by severity</h3>${barsDiv(sevRowsOf(secIssues))}<div class="cap">Solid = confirmed · hatched = suspected</div></div>` : ''}<div class="chart"><h3>OWASP Top 10:2025 coverage</h3>${barsDiv(owRows)}<div class="cap">Checks per category · green passed · red failed · amber blocked · grey other</div></div></div>
<h3>Coverage by OWASP Top 10:2025</h3>${table(['Category', 'Checks', 'Passed', 'Failed', 'Blocked', 'Other'], OWASP.map((o) => { const own = checks.filter((c) => c.owasp.startsWith(o.slice(0, 3))); const [p, f, b] = ['passed', 'failed', 'blocked'].map((s) => count(s, own)); return own.length ? [esc(o), own.length, p, f, b, own.length - p - f - b] : [esc(o), '0', '', '', '', '<small>not covered by this test</small>']; }))}
<h3>Checks</h3>${checks.length ? table(['Check', 'Test', 'OWASP', 'Mode', 'Result', 'Detail'], checks.map((c) => [esc(c.id), `<b>${esc(c.title)}</b><br><small>Expected: ${esc(c.expected)}</small>`, esc(c.owasp), esc(c.mode), badge(c.status), text(c.detail || c.findings.map((f) => f.title).join('\n') || c.evidence.slice(0, 3).join('\n'))])) : '<p>No check was executed.</p>'}
<h3>OWASP ZAP</h3><p class="muted">${security?.zap ? `Version ${esc(security.zap.version)} · ${esc(security.zap.status)}. ${esc(security.zap.detail || '')}` : 'ZAP was not used in this run.'}</p>${security?.zap?.alerts?.length ? table(['Alert', 'Risk', 'ZAP confidence', 'Addresses'], security.zap.alerts.map((z) => [`${esc(z.title)}${z.earlier ? '<br><small>known from an earlier ZAP run</small>' : ''}`, badge(z.severity), esc(z.zapConfidence), z.urls.length])) : ''}
${d.dismissed.length ? `<h3>Reviewed &amp; dismissed</h3><p class="muted">Duplicates are real weaknesses an issue above already covers. False alarms are not weaknesses.</p>${table(['Check', 'Finding', 'Result', 'Reason'], d.dismissed.map((x) => [esc(x.id), esc(x.title), x.decision === 'duplicate' ? 'Duplicate' : 'False alarm', esc(x.reason)]))}` : ''}`
    : '<p>Security testing was not authorised for this run, so this report says nothing about the website\u2019s security.</p>');

  if (secTested && secIssues.length) add('findings', 'Security findings', `${secIssues.length}`, `${toggles('#sec-findings')}<div id="sec-findings">${secIssues.map(issueCard).join('')}</div>`);

  add('a11y', 'Accessibility', a11yRows.length ? `${a11yRows.length}` : '', a11yRows.length
    ? `<p class="muted">Accessibility cases (axe, keyboard and focus checks).</p>${table(['Case', 'Function', 'Test', 'Result', 'Detail'], a11yRows.map((r) => [esc(r.id), esc(r.feature), esc(r.title), badge(r.status), text(r.status === 'failed' ? (r.analysis ? `${CAUSE_TEXT[r.analysis.cause]}: ${r.analysis.title}` : 'See failure analysis') : r.reason || '')]))}`
    : '<p>No dedicated accessibility cases were recorded in this run.</p>');

  add('exploratory', 'Exploratory testing', '', exploratory.length
    ? table(['Session', 'Goal', 'Minutes', 'Notes', 'Issues'], exploratory.map((s) => [esc(s.id), esc(s.goal), esc(s.minutes), list(s.notes), (s.issues ?? []).length]))
    : '<p>No exploratory session was carried out.</p>');

  add('fixes', 'Recommended fixes', '', issues.length
    ? `<p class="muted">Ordered by severity — fix confirmed Critical and High issues first.</p>${table(['Severity', 'Issue', 'Title', 'Confidence', 'Recommended fix'], issues.map((i) => [badge(i.severity), `<a href="#${esc(i.id)}">${esc(i.id)}</a>`, esc(i.title), esc(i.confidence), text(i.fix)]))}`
    : '<p>No issues to fix in the parts that were tested.</p>');

  add('coverage', 'Coverage &amp; limitations', '', `<h3>What this report does not show</h3>${list(a.limitations)}
<h3>Pages explored</h3>${inventory?.pages?.length ? table(['Page', 'Address', 'Access', 'Functions'], inventory.pages.map((p) => [esc(p.name), esc(p.url), `${p.signedIn ? 'signed in' : 'public'}${p.visited === false ? ', not visited' : ''}`, esc((p.functions ?? []).join(', '))])) : '<p>No page was recorded.</p>'}`);

  const confirmedSevere = issues.filter((i) => i.confidence === 'confirmed' && (severe(i) || i.critical));
  const suspected = issues.filter((i) => i.confidence === 'suspected');
  const nextSteps = [
    ...(confirmedSevere.length ? [`Remediate the ${n(confirmedSevere.length, 'confirmed high-risk issue')} first: ${confirmedSevere.map((i) => i.id).join(', ')}.`] : []),
    ...(issues.some((i) => i.confidence === 'confirmed' && i.severity === 'Medium') ? ['Address the confirmed Medium-severity issues.'] : []),
    ...(suspected.length ? [`Manually verify the ${n(suspected.length, 'suspected finding')} — they are not yet confirmed.`] : []),
    ...(blocked + rows.filter((r) => r.automation !== 'automated' && r.status !== 'passed').length ? ['Resolve blocked and unexecuted tests to close the coverage gaps listed above.'] : []),
    'Re-run this suite after the fixes to confirm the issues are resolved.',
  ];
  add('assessment', 'Final assessment', '', `
<div class="verdict v-${a.verdict.toLowerCase().replaceAll(' ', '-')}"><div class="vbig">${esc(a.verdict)}</div><div><strong>Why</strong>${list(a.reasons)}</div></div>
<h3>Major risks identified</h3>${confirmedSevere.length ? list(confirmedSevere.map((i) => `${i.id} (${i.severity}): ${i.title}`)) : '<p class="muted">No confirmed Critical or High issue in the parts that were tested.</p>'}
${suspected.length ? `<h3>Suspected items to verify</h3>${list(suspected.map((i) => `${i.id} (${i.severity}): ${i.title}`))}` : ''}
<h3>Recommended next steps</h3>${list(nextSteps)}`);

  const nav = S.map((s) => `<a href="#${s.id}">${esc(s.label.replace('&amp;', '&'))}${s.meta ? `<b>${esc(s.meta)}</b>` : ''}</a>`).join('');
  const body = S.map((s) => `<section id="${s.id}"><h2>${s.label}</h2>${s.inner}</section>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test report: ${esc(new URL(info.url).host)}</title><style>${CSS}</style></head><body>
<div class="shell"><aside class="side"><h1>QA &amp; Security Report</h1><div class="u">${esc(new URL(info.url).host)}</div><nav>${nav}</nav></aside><main>${body}</main></div>
<button id="top" aria-label="Back to top" title="Back to top">&#8593;</button><script>${JS}</script></body></html>`;
}

/** The id that the user gave the case, if the file has such a column. Otherwise the place in the file. */
function reference(d, r) {
  const ids = r.sourceRefs.flatMap((ref) => Object.entries(d.imported.find((x) => x.ref === ref) ?? {}).filter(([k]) => /^(id|no\.?|key|(test )?case ?(id|no\.?|number)|test ?id)$/i.test(k.trim())).map(([, v]) => v));
  return ids.length ? [...new Set(ids)].join(', ') : r.sourceRefs.join(', ');
}

/** The test cases as one Markdown document, grouped by function. A human-readable companion to test-cases.json. */
function markdown(d, a) {
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim();
  const numbered = (s = []) => s.map((x, i) => `${i + 1}. ${cell(x)}`).join('<br>');
  const by = (s) => d.rows.filter((r) => r.status === s).length;
  const out = [`# Test cases — ${new URL(d.info.url).host}`, ''];
  out.push(`- **Website:** ${d.info.url}`, `- **Run:** ${d.ref}`, `- **Environment:** ${d.info.environment}`, `- **Generated:** ${d.info.createdAt.slice(0, 16).replace('T', ' ')} UTC`, `- **Verdict:** ${a.verdict}`);
  out.push(`- **Cases:** ${d.rows.length} — ${by('passed')} passed, ${by('failed')} failed, ${by('flaky')} passed on repeat, ${by('blocked')} blocked, ${by('skipped')} skipped, ${by('not run')} not run`);
  const mine = d.rows.filter((r) => r.source === 'user').length;
  if (mine) out.push(`- **Supplied by you:** ${mine}`);
  out.push('');
  for (const f of [...new Set(d.rows.map((r) => r.feature))]) {
    out.push(`## ${cell(f)}`, '', '| ID | Title | Type | Priority | Suites | Automation | Status | Preconditions | Test data | Steps | Expected result |', '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of d.rows.filter((x) => x.feature === f))
      out.push(`| ${cell(r.id)} | ${cell(r.title)} | ${cell(r.type)} | ${cell(r.priority)} | ${cell(r.suites.join(', '))} | ${cell(r.automation)} | ${cell(r.status)} | ${cell([r.preconditions ?? []].flat().join('; '))} | ${cell(typeof r.testData === 'object' ? JSON.stringify(r.testData) : r.testData)} | ${numbered(r.steps)} | ${cell(r.expected)} |`);
    out.push('');
  }
  return `${out.join('\n')}\n`;
}

async function workbook(run, d, a) {
  const cell = (v) => (v === undefined || v === null || v === '' ? null : typeof v === 'number' ? { value: v, type: Number, alignVertical: 'top' } : { value: String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').slice(0, 32_000), type: String, wrap: true, alignVertical: 'top' });
  const numbered = (s = []) => s.map((x, i) => `${i + 1}. ${x}`).join('\n');
  const issueOf = (id) => d.issues.filter((i) => i.sources.includes(id)).map((i) => i.id).join(', ');
  const sheet = (name, columns, rows) => ({
    sheet: name, columns: columns.map(([, width]) => ({ width })), stickyRowsCount: 1,
    data: [columns.map(([title]) => ({ value: title, type: String, fontWeight: 'bold', backgroundColor: '#E2E2DF' })), ...rows.map((r) => r.map(cell))],
  });
  const heads = [['ID', 9], ['Function', 20], ['Page', 20], ['Title', 44], ['Type', 14], ['Priority', 9], ['Suites', 18], ['Source', 12], ['Your reference', 16], ['Preconditions', 28], ['Test data', 26], ['Steps', 48], ['Expected result', 40], ['Automation', 12], ['Status', 12], ['Actual result', 44], ['Issue', 12], ['Script', 34], ['Reason if not run', 34], ['Note', 34]];
  const line = (r) => [r.id, r.feature, r.page, r.title, r.type, r.priority, r.suites.join(', '), r.source, r.source === 'user' ? reference(d, r) : '', [r.preconditions ?? []].flat().join('\n'), typeof r.testData === 'object' ? JSON.stringify(r.testData) : r.testData, numbered(r.steps), r.expected, r.automation, r.status, r.status === 'passed' ? 'As expected' : r.result?.error, issueOf(r.id), r.result?.script, r.reason, r.note];
  const suite = (s) => d.rows.filter((r) => r.suites.includes(s)).map(line);
  await writeXlsx([
    sheet('Summary', [['Item', 28], ['Value', 90]], [['Website', d.info.url], ['Run', d.ref], ['Environment', d.info.environment], ['Verdict', a.verdict], ...a.reasons.map((r) => ['Reason', r]), ['Test cases', d.rows.length], ...['passed', 'failed', 'flaky', 'blocked', 'skipped', 'not run'].map((s) => [s, d.rows.filter((r) => r.status === s).length]), ...a.limitations.map((l) => ['Limitation', l])]),
    sheet('Functional', heads, d.rows.map(line)),
    sheet('Smoke', heads, suite('smoke')),
    sheet('Regression', heads, suite('regression')),
    sheet('Security', [['ID', 10], ['Test', 44], ['OWASP', 30], ['Mode', 10], ['Expected', 40], ['Status', 14], ['Detail', 50], ['Findings', 50], ['Issue', 14]], (d.security?.checks ?? []).map((c) => [c.id, c.title, c.owasp, c.mode, c.expected, c.status, c.detail || c.evidence.join('\n'), c.findings.map((f) => `${f.severity}: ${f.title}`).join('\n'), issueOf(c.id)])),
    sheet('Issues', [['ID', 12], ['Kind', 12], ['Severity', 12], ['Confidence', 12], ['Title', 44], ['Where', 40], ['Impact', 40], ['Steps', 48], ['Evidence', 48], ['How to fix', 44], ['Found by', 18]], d.issues.map((i) => [i.id, i.kind, i.severity, i.confidence, i.title, i.where, i.impact, numbered(i.steps), i.evidence, i.fix, i.sources.join(', ')])),
  ]).toFile(path.join(run.dir, 'test-cases.xlsx'));
}

export async function writeReport(run) {
  const data = redact(collect(run));
  const missing = data.rows.filter((r) => r.status === 'failed' && !r.analysis);
  if (missing.length) fail(`These failures are not analysed in analysis/failures.json: ${missing.map((r) => r.id).join(', ')}`);
  const assessment = judge(data);
  fs.writeFileSync(path.join(run.dir, 'report.html'), html(run, data, assessment));
  await workbook(run, data, assessment);
  fs.mkdirSync(path.join(run.dir, 'test-cases'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'test-cases', 'test-cases.md'), markdown(data, assessment));
  // A copy of the report where any user finds it directly, one flat file per run so runs never overwrite each other.
  const [site, runId] = run.ref.split('/');
  const results = path.join(ROOT, 'test-results');
  fs.mkdirSync(results, { recursive: true });
  const published = path.join(results, `${site}-${runId}-report.html`);
  fs.copyFileSync(path.join(run.dir, 'report.html'), published);
  const count = (s) => data.rows.filter((r) => r.status === s).length;
  const summary = { ...assessment, cases: Object.fromEntries(['passed', 'failed', 'flaky', 'blocked', 'skipped', 'not run'].map((s) => [s, count(s)])), issues: data.issues.map(({ id, kind, severity, confidence, title, sources }) => ({ id, kind, severity, confidence, title, sources })) };
  writeJson(run, 'analysis/assessment.json', summary);
  console.log(`${JSON.stringify(summary, null, 2)}\nReport: runs/${run.ref}/report.html\nReport copy: test-results/${site}-${runId}-report.html\nTest cases: runs/${run.ref}/test-cases/test-cases.md and test-cases.xlsx\nWorkbook: runs/${run.ref}/test-cases.xlsx`);
}
