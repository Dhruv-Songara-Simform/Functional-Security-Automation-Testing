import path from 'node:path';
import { EvidenceManager } from '../storage/evidence-manager';
import type { FailureFinding, FunctionalResults, Inventory, RunManifest, TestCase, TestResult } from '../types';
import { badge, duration, esc, factTable, filters, layout, list, proportionBar, tile } from './templates/layout';

export function countResults(results: TestResult[]) {
  const n = (s: TestResult['status']) => results.filter((r) => r.status === s).length;
  const passed = n('passed');
  const failed = n('failed');
  return {
    total: results.length,
    passed,
    failed,
    skipped: n('skipped'),
    blocked: n('blocked'),
    flaky: results.filter((r) => r.flaky).length,
    executed: passed + failed,
    /** Share of executed tests. Blocked and skipped tests were not executed, so they are left out. */
    passRate: passed + failed ? Math.round((passed / (passed + failed)) * 1000) / 10 : 0,
  };
}

const ORDER: TestResult['status'][] = ['failed', 'blocked', 'skipped', 'passed'];

export function functionalReportHtml(input: {
  manifest: RunManifest;
  inventory: Inventory;
  cases: TestCase[];
  results: FunctionalResults;
  failures: FailureFinding[];
  artifactsDir: string;
  reportDir: string;
}): string {
  const { manifest, inventory, cases, results, failures } = input;
  const c = countResults(results.results);
  const byId = new Map(cases.map((t) => [t.id, t]));
  const findings = new Map(failures.map((f) => [f.testCaseId, f]));
  const parts = (rs: TestResult[]) => (['passed', 'failed', 'blocked', 'skipped'] as const).map((key) => ({ key, count: rs.filter((r) => r.status === key).length }));

  const modules = Map.groupBy(results.results, (r) => byId.get(r.testCaseId)?.module ?? 'Other');
  const moduleRows = [...modules]
    .map(([name, rs]) => {
      const m = countResults(rs);
      return `<tr><td>${esc(name)}</td><td class="n">${m.total}</td><td class="n">${m.passed}</td><td class="n">${m.failed}</td><td class="n">${m.blocked}</td><td class="n">${m.skipped}</td><td class="n">${m.executed ? `${m.passRate}%` : '-'}</td></tr>`;
    })
    .join('');

  const detail = (r: TestResult) => {
    const t = byId.get(r.testCaseId);
    const f = findings.get(r.testCaseId);
    const attempts = r.attempts
      .map((a, i) => {
        if (a.status === 'passed' && !r.flaky) return '';
        const copy = (file: string | undefined, name: string) => EvidenceManager.copyInto(input.reportDir, file && path.join(input.artifactsDir, file), 'evidence', `${r.testCaseId}-attempt-${i + 1}${name}`);
        const shot = copy(a.screenshot, '.png');
        const trace = copy(a.trace, '-trace.zip');
        return `<h3>Attempt ${i + 1}: ${esc(a.status)} (${duration(a.durationMs)})</h3>${a.error ? `<pre>${esc(a.error)}</pre>` : ''}${trace ? `<p><a href="${trace}">Download trace</a> <span class="muted">open with: npx playwright show-trace &lt;file&gt;</span></p>` : ''}${shot ? `<a href="${shot}"><img class="shot" loading="lazy" src="${shot}" alt="Screenshot at failure"></a>` : ''}`;
      })
      .join('');
    return `<details data-status="${r.status}"><summary>${badge(r.status)}<code>${esc(r.testCaseId)}</code><span class="grow">${esc(r.title)}${r.flaky ? ' <span class="tag">passed on retry</span>' : ''}</span><span class="muted">${esc(t?.priority)} &middot; ${esc(t?.feature)} &middot; ${duration(r.durationMs)}</span></summary><div>
${factTable([
  ['Page', `${esc(t?.page)} <code>${esc(t?.pageUrl)}</code>`],
  ['Preconditions', esc(t?.preconditions.join('; '))],
  ['Test data', `<code>${esc(Object.entries(t?.testData ?? {}).map(([k, v]) => `${k} = ${v}`).join('; ') || 'none')}</code>`],
  ['Expected result', esc(t?.expectedResult)],
  ['Actual result', `<code>${esc(r.actual)}</code>`],
  ['Script', `<code>${esc(t?.specFile ?? 'not generated')}</code>`],
  ...(f ? ([['Classification', `${esc(f.category)} (${f.basis}, ${f.confidence} confidence)`], ['Likely cause', esc(f.cause)], ['Suggested fix', esc(f.suggestedFix)]] as [string, string][]) : []),
])}<h3>Steps</h3>${list(t?.steps ?? [], true)}${attempts}</div></details>`;
  };

  const groups = Map.groupBy(failures, (f) => f.groupKey);
  const cov = inventory.coverage;
  const body = `
${cov.limitReached ? '<p class="notice">The page limit was reached, so part of the site was not explored. Raise AGENT_MAX_PAGES for fuller coverage.</p>' : ''}
<div class="tiles">${tile('Pass rate', c.executed ? `${c.passRate}%` : '-', 'of executed tests')}${tile('Test cases', c.total)}${tile('Passed', c.passed, c.flaky ? `${c.flaky} only on retry` : '')}${tile('Failed', c.failed)}${tile('Blocked', c.blocked)}${tile('Skipped', c.skipped)}${tile('Duration', duration(results.durationMs))}</div>
${proportionBar(parts(results.results))}
<h2>Execution</h2>${factTable([
    ['Target website', `<a href="${esc(manifest.websiteUrl)}">${esc(manifest.websiteUrl)}</a>`],
    ['Execution ID', esc(`${manifest.siteId}/${manifest.runId}`)],
    ['Execution date', esc(results.startedAt)],
    ['Browser', esc(results.browser)],
    ['Environment', esc(`Node ${process.version}, ${process.platform}`)],
    ['Authentication', esc(`${inventory.auth.status}${inventory.auth.detail ? `: ${inventory.auth.detail}` : ''}`)],
    ['Coverage', `${cov.visited} pages visited, ${cov.queuedNotVisited} known but not visited, ${inventory.inaccessible.length} not readable`],
  ])}
<h2>Results by module</h2><div class="scroll"><table><thead><tr><th>Module</th><th class="n">Total</th><th class="n">Passed</th><th class="n">Failed</th><th class="n">Blocked</th><th class="n">Skipped</th><th class="n">Pass rate</th></tr></thead><tbody>${moduleRows}</tbody></table></div>
${groups.size ? `<h2>Failure groups</h2><div class="scroll"><table><thead><tr><th class="n">Tests</th><th>Cause</th><th>Category</th><th>Basis</th><th>Suggested fix</th></tr></thead><tbody>${[...groups.values()].sort((a, b) => b.length - a.length).map((g) => `<tr><td class="n">${g.length}</td><td>${esc(g[0].cause)}</td><td>${esc(g[0].category)}</td><td>${g[0].basis}, ${g[0].confidence}</td><td>${esc(g[0].suggestedFix)}</td></tr>`).join('')}</tbody></table></div>` : ''}
<h2>Test cases</h2>${filters(ORDER.filter((s) => results.results.some((r) => r.status === s)))}
${ORDER.flatMap((s) => results.results.filter((r) => r.status === s)).map(detail).join('\n')}`;
  return layout('Functional test report', body, `${manifest.websiteUrl} - ${manifest.siteId}/${manifest.runId}`);
}
