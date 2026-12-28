import fs from 'node:fs';
import path from 'node:path';
import type { FunctionalResults, Inventory, RunManifest, SecurityResults, SecurityScope } from '../types';
import { redact } from '../utils/secrets-manager';
import { countResults } from './functional-reporter';
import { SEVERITIES } from './security-reporter';

/** Final redaction pass, then write. Reports are the files most likely to be shared. */
export function writeReport(dir: string, html: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(file, redact(html));
  return file;
}

export function finalSummaryMarkdown(input: {
  manifest: RunManifest;
  inventory?: Inventory;
  functional?: FunctionalResults;
  scope?: SecurityScope;
  security?: SecurityResults;
  reports: { functional?: string; security?: string };
}): string {
  const { manifest: m, inventory, functional, scope, security } = input;
  const out = [`# Execution summary: ${m.websiteUrl}`, '', `- Run: ${m.siteId}/${m.runId}`, `- Started: ${m.startTime}`, `- Browser: ${m.browserVersion ? `Chromium ${m.browserVersion}` : 'not started'}`, ''];
  if (inventory) out.push('## Discovery', '', `- ${inventory.coverage.visited} pages visited, ${inventory.inaccessible.length} not readable, ${inventory.coverage.queuedNotVisited} not visited because of limits`, `- Authentication: ${inventory.auth.status}${inventory.auth.detail ? ` (${inventory.auth.detail})` : ''}`, '');
  out.push('## Functional testing', '');
  if (functional) {
    const c = countResults(functional.results);
    out.push(`- ${c.total} test cases: ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped`, `- Pass rate of the ${c.executed} executed tests: ${c.passRate}%`);
    if (c.flaky) out.push(`- ${c.flaky} passed only on retry`);
    if (input.reports.functional) out.push(`- Report: ${input.reports.functional}`);
  } else out.push('- Not executed');
  out.push('', '## Security testing', '');
  if (security && scope?.authorized) {
    const s = (x: string) => security.cases.filter((c) => c.status === x).length;
    out.push(`- ${security.cases.length} checks: ${s('passed')} passed, ${s('failed')} failed, ${s('blocked')} blocked, ${s('error')} errors, ${s('not-applicable')} not applicable`);
    out.push(`- Findings: ${SEVERITIES.map((v) => `${security.findings.filter((f) => f.severity === v).length} ${v}`).join(', ')}`, `- Confirmed: ${security.findings.filter((f) => f.confidence === 'confirmed').length}, suspected: ${security.findings.filter((f) => f.confidence === 'suspected').length}`);
    if (input.reports.security) out.push(`- Report: ${input.reports.security}`);
  } else out.push(`- Blocked: ${scope?.reason ?? 'no authorization was given'}`);
  out.push('', '## Stages', '', '| Stage | Status | Detail |', '|---|---|---|', ...Object.entries(m.stages).map(([k, v]) => `| ${k} | ${v.status} | ${(v.detail ?? '').replaceAll('|', '\\|').replace(/\s+/g, ' ')} |`));
  return out.join('\n') + '\n';
}
