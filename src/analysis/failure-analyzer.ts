import type { FailureFinding, FunctionalResults, TestCase } from '../types';
import { classifyFailure } from './root-cause-classifier';

/** Analyses final failures and first-attempt failures hidden by a passing retry. */
export function analyzeFailures(results: FunctionalResults, cases: TestCase[], origin: string): FailureFinding[] {
  const byId = new Map(cases.map((c) => [c.id, c]));
  return results.results
    .filter((r) => r.status === 'failed' || r.flaky)
    .map((r) => {
      const testCase = byId.get(r.testCaseId);
      const { verdict, evidence } = classifyFailure(r, testCase, origin);
      const first = r.attempts[0];
      const files = [first?.screenshot && `Screenshot: ${first.screenshot}`, first?.trace && `Trace: ${first.trace}`].filter((x): x is string => !!x);
      return {
        testCaseId: r.testCaseId,
        title: r.title,
        error: (first?.error ?? r.actual).slice(0, 2_000),
        ...verdict,
        evidence: [...(r.flaky ? ['Failed first, then passed on retry: the behaviour is intermittent'] : []), ...evidence, ...files],
        groupKey: `${verdict.category}: ${verdict.cause}`,
      };
    });
}

export function failureMarkdown(findings: FailureFinding[], target: string): string {
  if (!findings.length) return `# Failure analysis: ${target}\n\nNo functional test failed.\n`;
  const groups = Map.groupBy(findings, (f) => f.groupKey);
  const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
  const out = [`# Failure analysis: ${target}`, '', `${findings.length} failure(s) in ${groups.size} group(s).`, '', '"Supported" means the evidence shows the cause directly. "Hypothesis" means the evidence is consistent with it but does not prove it.', '', '| Tests | Category | Cause | Basis | Confidence |', '|---|---|---|---|---|'];
  out.push(...sorted.map(([, g]) => `| ${g.length} | ${g[0].category} | ${g[0].cause} | ${g[0].basis} | ${g[0].confidence} |`));
  for (const [, g] of sorted) {
    out.push('', `## ${g[0].cause} (${g.length})`, '', `- Category: ${g[0].category}`, `- Basis: ${g[0].basis}, ${g[0].confidence} confidence`, `- Suggested fix: ${g[0].suggestedFix}`);
    for (const f of g) {
      out.push('', `### ${f.testCaseId}: ${f.title}`, '', '```text', f.error.slice(0, 900), '```', '', ...f.evidence.map((e) => `- ${e}`));
    }
  }
  return out.join('\n') + '\n';
}
