import path from 'node:path';
import { AgentContext } from '../agent/agent-context';
import { Orchestrator } from '../agent/orchestrator';
import { createRun, loadRun } from '../storage/run-manager';
import type { RunManifest } from '../types';
import { errorMessage } from '../utils/error-handler';
import { validateTargetUrl } from '../utils/url-validator';
import { OPTIONS_HELP, parseAgentOptions } from './options';
import { Prompter } from './prompter';

const BANNER = `=============================================
       AI AUTOMATION TESTING AGENT
=============================================
`;

async function askUrl(prompter: Prompter): Promise<URL> {
  for (let i = 0; i < 3; i++) {
    const answer = await prompter.ask('Enter the website URL:\n> ');
    try {
      return validateTargetUrl(answer);
    } catch (e) {
      console.log(errorMessage(e));
      if (!answer) break;
    }
  }
  throw new Error('No valid URL was entered.');
}

async function main(): Promise<number> {
  const { options, positionals, help } = parseAgentOptions(process.argv.slice(2));
  if (help) {
    console.log(`Usage: npm run agent -- [url] [options]\n${OPTIONS_HELP}`);
    return 0;
  }
  console.log(BANNER);
  const prompter = new Prompter(options.nonInteractive);
  try {
    let manifest: RunManifest;
    if (options.resume) manifest = loadRun(options.resume);
    else {
      const given = options.url ?? positionals[0];
      manifest = createRun((given ? validateTargetUrl(given) : await askUrl(prompter)).toString());
    }
    const ctx = new AgentContext(manifest, options, prompter);
    ctx.log.info(`Target: ${manifest.websiteUrl}\nRun:    ${manifest.siteId}/${manifest.runId}\n`);
    const status = await new Orchestrator(ctx).run();

    const rel = (dir: string, file = 'index.html') => path.relative(process.cwd(), path.join(dir, file)).split(path.sep).join('/');
    const message = { completed: 'Execution completed.', 'completed-with-blocked-stages': 'Execution finished, but some stages were blocked:', failed: 'Execution finished with failed stages:', 'in-progress': 'Execution is incomplete:' }[status];
    ctx.log.info(`\n${message}`);
    for (const [stage, s] of Object.entries(manifest.stages)) if (s.status !== 'completed') ctx.log.info(`  ${s.status.padEnd(8)} ${stage}: ${s.detail ?? ''}`);
    const report = (stage: 'functional-report' | 'security-report', dir: string) => (manifest.stages[stage]?.status === 'completed' ? rel(dir) : 'not generated');
    ctx.log.info(`\nFunctional report:\n${report('functional-report', ctx.paths.functionalReport)}\n\nSecurity report:\n${report('security-report', ctx.paths.securityReport)}\n\nSummary:\n${rel(ctx.paths.artifacts, 'final-summary.md')}`);
    return status === 'failed' ? 1 : 0;
  } finally {
    prompter.close();
  }
}

main().then(
  (code) => (process.exitCode = code),
  (e: unknown) => {
    console.error(`\n${errorMessage(e)}`);
    process.exitCode = 1;
  },
);
