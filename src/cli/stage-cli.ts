import { AgentContext } from '../agent/agent-context';
import { Orchestrator } from '../agent/orchestrator';
import { createRun, loadRun } from '../storage/run-manager';
import { STAGES, type StageName } from '../types';
import { errorMessage } from '../utils/error-handler';
import { validateTargetUrl } from '../utils/url-validator';
import { OPTIONS_HELP, parseAgentOptions } from './options';
import { Prompter } from './prompter';

const USAGE = `Usage:
  npm run stage -- create --url <url>                    Create an empty run and print its reference
  npm run stage -- status --run <site>/<run>             Print the manifest
  npm run stage -- <stage> [<stage>...] --run <site>/<run>  Run only these stages

Stages: ${STAGES.join(', ')}
${OPTIONS_HELP}`;

/** Runs single stages for the Claude agents and Skills. It never asks questions. */
async function main(): Promise<number> {
  const { options, positionals, help, run } = parseAgentOptions(process.argv.slice(2));
  if (help || !positionals.length) {
    console.log(USAGE);
    return help ? 0 : 1;
  }
  if (positionals[0] === 'create') {
    const manifest = createRun(validateTargetUrl(options.url ?? '').toString());
    new AgentContext(manifest, options, new Prompter(true)).state.save();
    console.log(`${manifest.siteId}/${manifest.runId}`);
    return 0;
  }
  if (!run) throw new Error('--run <site>/<run> is required.');
  const manifest = loadRun(run);
  if (positionals[0] === 'status') {
    const { generatedFiles, ...rest } = manifest;
    console.log(JSON.stringify({ ...rest, generatedFiles: generatedFiles.length }, null, 2));
    return 0;
  }
  const unknown = positionals.filter((p) => !(STAGES as readonly string[]).includes(p));
  if (unknown.length) throw new Error(`Unknown stage: ${unknown.join(', ')}. Known: ${STAGES.join(', ')}`);
  const only = positionals as StageName[];
  await new Orchestrator(new AgentContext(manifest, { ...options, nonInteractive: true }, new Prompter(true))).run(only);
  let ok = true;
  for (const s of only) {
    const r = manifest.stages[s];
    console.log(`${s}: ${r?.status ?? 'not run'}${r?.detail ? ` - ${r.detail}` : ''}`);
    ok &&= r?.status === 'completed';
  }
  return ok ? 0 : 1;
}

main().then(
  (code) => (process.exitCode = code),
  (e: unknown) => {
    console.error(errorMessage(e));
    process.exitCode = 1;
  },
);
