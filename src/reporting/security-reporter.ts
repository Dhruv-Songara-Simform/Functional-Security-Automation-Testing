import type { RunManifest, SecurityFinding, SecurityResults, SecurityScope, Severity } from '../types';
import { badge, duration, esc, factTable, filters, layout, list, proportionBar, tile } from './templates/layout';

export const SEVERITIES: Severity[] = ['Critical', 'High', 'Medium', 'Low', 'Informational'];

export function securityReportHtml(manifest: RunManifest, scope: SecurityScope, results: SecurityResults): string {
  const n = (s: string) => results.cases.filter((c) => c.status === s).length;
  const findings = [...results.findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const finding = (f: SecurityFinding) => `<details open><summary>${badge(f.severity)}<code>${esc(f.id)}</code><span class="grow">${esc(f.title)}</span><span class="tag">${f.confidence}</span></summary><div>${factTable([
    ['Category', `${esc(f.category)} (${esc(f.owasp)}${f.cwe ? `, ${esc(f.cwe)}` : ''})`],
    ['Confidence', f.confidence === 'confirmed' ? 'Confirmed: directly observed' : 'Suspected: an indicator, not proof'],
    ['Manual verification', f.manualVerification === 'required' ? 'Required before acting on this finding' : 'Not required'],
    ['Source', esc(f.source)],
    ['Affected URLs', f.urls.map((u) => `<code>${esc(u)}</code>`).join('<br>')],
    ['Remediation', esc(f.remediation)],
  ])}<h3>Evidence</h3>${list(f.evidence)}<h3>Reproduction</h3>${list(f.reproduction, true)}</div></details>`;
  const statuses = ['failed', 'blocked', 'error', 'passed', 'not-applicable'];
  const body = `
<div class="tiles">${tile('Checks', results.cases.length)}${tile('Passed', n('passed'))}${tile('Failed', n('failed'))}${tile('Blocked', n('blocked'))}${tile('Not applicable', n('not-applicable'))}${tile('Errors', n('error'))}${tile('Findings', findings.length, `${findings.filter((f) => f.confidence === 'confirmed').length} confirmed`)}</div>
<h2>Findings by severity</h2>${findings.length ? proportionBar(SEVERITIES.map((s) => ({ key: s, count: findings.filter((f) => f.severity === s).length }))) : '<p>No finding was recorded by the checks that ran.</p>'}
<p class="notice">Automated checks find indicators. The absence of findings does not show that the application is secure.</p>
<h2>Scope</h2>${factTable([
    ['Target URL', esc(manifest.websiteUrl)],
    ['Execution ID', esc(`${manifest.siteId}/${manifest.runId}`)],
    ['Authorized by', esc(`${scope.authorizedBy ?? '-'} at ${scope.authorizedAt ?? '-'}`)],
    ['Environment', esc(scope.environment)],
    ['Approved hosts', esc(scope.allowedHosts.join(', '))],
    ['Approved paths', esc(scope.allowedPaths.join(', '))],
    ['Excluded paths', esc(scope.excludedPaths.join(', ') || 'none')],
    ['Permitted methods', esc(scope.methods.join(', '))],
    ['Scan date', esc(results.startedAt)],
    ['Duration', duration(results.durationMs)],
    ['Requests sent by built-in checks', String(results.requestsSent)],
    ['Tools', esc(results.tools.join(', '))],
  ])}
<h2>Findings</h2>${findings.map(finding).join('\n') || '<p class="muted">None</p>'}
<h2>All checks</h2>${filters(statuses.filter((s) => n(s) > 0))}
${statuses
  .flatMap((s) => results.cases.filter((c) => c.status === s))
  .map(
    (c) => `<details data-status="${c.status}"><summary>${badge(c.status)}<code>${esc(c.id)}</code><span class="grow">${esc(c.title)}</span><span class="muted">${esc(c.category)} &middot; ${c.mode}</span></summary><div>${factTable([
      ['Affected URL', `<code>${esc(c.url)}</code>`],
      ['OWASP reference', esc(c.owasp)],
      ['Preconditions', esc(c.preconditions.join('; ') || 'None')],
      ['Test data', `<code>${esc(c.testData || 'none')}</code>`],
      ['Expected secure behaviour', esc(c.expectedSecureBehaviour)],
      ['Risk', esc(c.risk)],
      ['Severity if it fails', esc(c.severity)],
      ['Result', esc(c.detail ?? c.status)],
    ])}<h3>Steps</h3>${list(c.steps, true)}<h3>Evidence</h3>${list(c.evidence)}</div></details>`,
  )
  .join('\n')}`;
  return layout('Security test report', body, `${manifest.websiteUrl} - ${manifest.siteId}/${manifest.runId}`);
}
