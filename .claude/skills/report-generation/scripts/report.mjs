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
const tile = (label, value, note = '') => `<div class="tile"><div>${esc(label)}</div><b>${esc(value)}</b><small>${esc(note)}</small></div>`;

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

const CSS = `:root{color-scheme:light dark;--bg:#f6f6f5;--card:#fff;--ink:#191919;--soft:#5c5c5c;--line:#deded9;--good:#0aac23;--warn:#fbb315;--high:#f18a59;--bad:#dc3c3d;--calm:#6aa5e8;--none:#a3a3a0;--link:#1757ac}
@media (prefers-color-scheme:dark){:root{--bg:#111;--card:#1b1b1b;--ink:#efefef;--soft:#adadad;--line:#353535;--link:#84b9f3}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,"Segoe UI",sans-serif;overflow-wrap:break-word}main,header{max-width:1140px;margin:0 auto;padding:24px 20px}header{padding-bottom:0}h1{font-size:28px;margin:0}h2{font-size:20px;margin:44px 0 12px}h3{font-size:16px;margin:22px 0 8px}a{color:var(--link)}p{max-width:80ch}
nav{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:14px}.muted,small,figcaption{color:var(--soft);font-size:13px}.verdict{background:var(--card);border:1px solid var(--line);border-left:8px solid var(--none);border-radius:8px;padding:16px 20px;margin:22px 0}.verdict strong{font-size:24px}.v-not-ready{border-left-color:var(--bad)}.v-inconclusive,.v-ready-with-conditions{border-left-color:var(--warn)}.v-ready{border-left-color:var(--good)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.tile{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 14px}.tile div{color:var(--soft);font-size:13px}.tile b{display:block;font-size:26px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line)}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}td{min-width:70px}td:first-child{white-space:nowrap}thead th{font-size:13px;color:var(--soft);white-space:nowrap}
.badge{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-size:13px;font-weight:600}.badge i{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--none);color:#111;font:700 11px/1 system-ui}.s-passed i{background:var(--good)}.s-failed i,.s-critical i{background:var(--bad);color:#fff}.s-high i{background:var(--high)}.s-medium i,.s-blocked i,.s-flaky i,.s-error i{background:var(--warn)}.s-low i{background:var(--calm)}
details{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:8px 0}summary{cursor:pointer;padding:11px 14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}summary span.grow{flex:1 1 260px;font-weight:600}details>div{padding:0 16px 14px}dl{display:grid;grid-template-columns:150px minmax(0,1fr);gap:8px 14px;margin:0}dt{color:var(--soft)}dd{margin:0}dd ol,dd ul{margin:0;padding-left:20px}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.45 ui-monospace,Consolas,monospace;max-height:320px;overflow:auto}figure{margin:14px 0 0}img{max-width:100%;border:1px solid var(--line);border-radius:6px}
.filter{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.filter button{font:inherit;font-size:13px;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:4px 12px;cursor:pointer}.filter button[aria-pressed=true]{border-color:var(--ink);font-weight:600}[hidden]{display:none!important}
@media(max-width:600px){dl{grid-template-columns:1fr;gap:2px}dd{margin-bottom:10px}}@media print{body{background:#fff;font-size:11px}.filter,nav{display:none}details,tr,.verdict{break-inside:avoid}pre{max-height:none}}`;
const JS = `document.querySelectorAll('.filter').forEach(f=>f.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;f.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));document.querySelectorAll('#cases tbody tr').forEach(r=>{r.hidden=b.dataset.s!=='all'&&r.dataset.s!==b.dataset.s})}));addEventListener('beforeprint',()=>document.querySelectorAll('details').forEach(d=>{d.open=true}))`;

function html(run, d, a) {
  const { info, inventory, rows, issues, security, scope, exploratory } = d;
  const budget = { left: 12_000_000 };
  const count = (s, of = rows) => of.filter((r) => r.status === s).length;
  const features = [...new Set(rows.map((r) => r.feature))];
  const statuses = ['passed', 'failed', 'flaky', 'blocked', 'skipped', 'not run'];
  const checks = security?.checks ?? [];
  const userRows = rows.filter((r) => r.source === 'user');
  const functional = issues.filter((i) => i.kind === 'Functional').length;
  const issueCard = (i) => `<details id="${i.id}"${severe(i) ? ' open' : ''}><summary>${badge(i.severity)}<span class="grow">${i.id} ${esc(i.title)}</span><small>${esc(i.kind)}, ${esc(i.confidence)}</small></summary><div><dl>${fact('Where', text(i.where))}${fact('Impact', text(i.impact))}${fact('Steps', list(i.steps, 'ol'))}${fact('Expected', text(i.expected))}${fact('Actual', text(i.actual))}${fact('Evidence', i.evidence ? `<pre>${esc(i.evidence)}</pre>` : '')}${fact('How to fix', text(i.fix))}${fact('Reference', esc([i.owasp, i.cwe].filter(Boolean).join(', ')))}${fact('Found by', esc(i.sources.join(', ')))}</dl>${pictures(run, i.files, budget)}</div></details>`;
  const caseTable = (list) => table(['Case', 'Function', 'Test', 'Type', 'Priority', 'Source', 'Result', 'Detail'], list.map((r) => [
    esc(r.id), esc(r.feature), `<b>${esc(r.title)}</b><br><small>Expected: ${esc(r.expected)}${r.note ? `<br>Note: ${esc(r.note)}` : ''}</small>`, esc(r.type), esc(r.priority), esc(r.source), badge(r.status),
    text(r.status === 'failed' ? `${r.analysis ? `${CAUSE_TEXT[r.analysis.cause]}: ${r.analysis.title}` : 'Not analysed'}` : r.reason ?? (['flaky', 'skipped'].includes(r.status) ? r.result?.error?.split('\n')[0] : '')),
  ]), (i) => ` data-s="${esc(list[i].status)}"`);
  const securitySection = !scope || scope.mode === 'none'
    ? '<p>Security was not tested, because no permission was given.</p>'
    : `<p>Mode: ${esc(scope.mode)}. Hosts: ${esc(scope.hosts.join(', '))}. ${scope.excludedPaths.length ? `Excluded: ${esc(scope.excludedPaths.join(', '))}. ` : ''}Permission: ${esc(scope.authorizedBy)}, ${esc(scope.recordedAt.slice(0, 10))}.</p>
<h3>Coverage by OWASP Top 10:2025</h3>${table(['Category', 'Checks', 'Passed', 'Failed', 'Blocked', 'Other'], OWASP.map((o) => {
  const own = checks.filter((c) => c.owasp.startsWith(o.slice(0, 3)));
  const [p, f, b] = ['passed', 'failed', 'blocked'].map((s) => count(s, own));
  return own.length ? [esc(o), own.length, p, f, b, own.length - p - f - b] : [esc(o), '0', '', '', '', '<small>not covered by this test</small>'];
}))}
<h3>Checks</h3>${checks.length ? table(['Check', 'Test', 'OWASP', 'Mode', 'Result', 'Detail'], checks.map((c) => [esc(c.id), `<b>${esc(c.title)}</b><br><small>Expected: ${esc(c.expected)}</small>`, esc(c.owasp), esc(c.mode), badge(c.status), text(c.detail || c.findings.map((f) => f.title).join('\n') || c.evidence.slice(0, 3).join('\n'))])) : '<p>No check was executed.</p>'}
<h3>OWASP ZAP</h3><p>ZAP rates by general rules. The issues above show the rating for this website. ${security?.zap ? `Version ${esc(security.zap.version)}, ${esc(security.zap.status)}. ${esc(security.zap.detail)}` : 'ZAP was not used.'}</p>${security?.zap?.alerts.length ? table(['Alert', 'Risk', 'ZAP confidence', 'Addresses'], security.zap.alerts.map((z) => [`${esc(z.title)}${z.earlier ? '<br><small>known from an earlier ZAP run</small>' : ''}`, badge(z.severity), esc(z.zapConfidence), z.urls.length])) : ''}
${d.dismissed.length ? `<h3>Reviewed findings</h3><p>Duplicates are real weaknesses that an issue above already covers. False alarms are not weaknesses.</p>${table(['Check', 'Finding', 'Result', 'Reason'], d.dismissed.map((x) => [esc(x.id), esc(x.title), x.decision === 'duplicate' ? 'Duplicate' : 'False alarm', esc(x.reason)]))}` : ''}`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test report: ${esc(new URL(info.url).host)}</title><style>${CSS}</style></head><body>
<header><h1>Website test report</h1><p class="muted">${esc(info.url)}<br>Run ${esc(d.ref)}, ${esc(info.createdAt.slice(0, 16).replace('T', ' '))} UTC, ${esc(info.environment)}</p><nav><a href="#issues">Issues</a><a href="#functional">Functional tests</a><a href="#security">Security tests</a><a href="#scope">Coverage and limits</a></nav></header><main>
<section class="verdict v-${a.verdict.toLowerCase().replaceAll(' ', '-')}"><strong>${esc(a.verdict)}</strong>${list(a.reasons.slice(0, 8))}${a.reasons.length > 8 ? `<p class="muted">And ${a.reasons.length - 8} more, see below.</p>` : ''}</section>
<div class="tiles">${tile('Test cases', rows.length, userRows.length ? `${userRows.length} supplied by you` : '')}${tile('Passed', count('passed'), `of ${n(rows.length, 'case')}`)}${tile('Failed', count('failed'))}${tile('Not executed', rows.length - count('passed') - count('failed') - count('flaky'), 'blocked, skipped or not run')}${tile('Functional issues', functional)}${tile('Security issues', scope && scope.mode !== 'none' ? issues.length - functional : 'not tested')}</div>
<h2 id="issues">Issues</h2>${issues.length ? `${table(['Severity', ...['confirmed', 'suspected'].map((c) => c[0].toUpperCase() + c.slice(1))], SEVERITIES.filter((s) => issues.some((i) => i.severity === s)).map((s) => [badge(s), ...['confirmed', 'suspected'].map((c) => issues.filter((i) => i.severity === s && i.confidence === c).length)]))}<p class="muted">Confirmed: the evidence shows the problem directly. Suspected: a person should check it.</p>${issues.map(issueCard).join('')}` : '<p>No issue was found in the parts that were tested.</p>'}
<h2 id="functional">Functional tests</h2><h3>By function</h3>${table(['Function', 'Cases', 'Passed', 'Failed', 'Passed on repeat', 'Blocked, skipped or not run'], features.map((f) => {
  const own = rows.filter((r) => r.feature === f);
  const [p, x, k] = ['passed', 'failed', 'flaky'].map((s) => count(s, own));
  return [esc(f), own.length, p, x, k, own.length - p - x - k];
}))}
${userRows.length ? `<h3>Your test cases</h3>${table(['Your reference', 'Case', 'Test', 'Result', 'Remark'], userRows.map((r) => [esc(reference(d, r)), esc(r.id), esc(r.title), badge(r.status), text([r.reason, r.analysis?.title, r.note].filter(Boolean).join('\n'))]))}` : ''}
<h3>All test cases</h3><div class="filter" role="group" aria-label="Filter by result"><button data-s="all" aria-pressed="true">All ${rows.length}</button>${statuses.filter((s) => count(s)).map((s) => `<button data-s="${s}" aria-pressed="false">${s} ${count(s)}</button>`).join('')}</div><div id="cases">${caseTable(rows)}</div>
${d.failures.length ? `<h3>Failure analysis</h3>${table(['Cause', 'Finding', 'Cases', 'Explanation', 'Suggested fix'], d.failures.map((f) => [esc(CAUSE_TEXT[f.cause]), esc(f.title), esc(f.cases.join(', ')), text(f.explanation), text(f.fix)]))}` : ''}
<h3>Exploratory testing</h3>${exploratory.length ? table(['Session', 'Goal', 'Minutes', 'Notes', 'Issues'], exploratory.map((s) => [esc(s.id), esc(s.goal), esc(s.minutes), list(s.notes), (s.issues ?? []).length])) : '<p>No session was carried out.</p>'}
<h2 id="security">Security tests</h2>${securitySection}
<h2 id="scope">Coverage and limits</h2><h3>What this report does not show</h3>${list(a.limitations)}
<h3>Pages</h3>${inventory?.pages?.length ? table(['Page', 'Address', 'Access', 'Functions'], inventory.pages.map((p) => [esc(p.name), esc(p.url), `${p.signedIn ? 'signed in' : 'public'}${p.visited === false ? ', not visited' : ''}`, esc((p.functions ?? []).join(', '))])) : '<p>No page was recorded.</p>'}
</main><script>${JS}</script></body></html>`;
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
