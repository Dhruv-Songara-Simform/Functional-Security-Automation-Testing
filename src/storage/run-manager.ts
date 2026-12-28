import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../config/environment.config';
import type { RunManifest } from '../types';
import { siteId } from '../utils/url-validator';

const OUTPUT_ROOT = () => process.env.AGENT_OUTPUT_ROOT ?? ROOT;

export interface RunPaths {
  artifacts: string;
  functionalReport: string;
  securityReport: string;
}

export function runPaths(site: string, runId: string): RunPaths {
  const root = OUTPUT_ROOT();
  return {
    artifacts: path.join(root, 'artifacts', site, runId),
    functionalReport: path.join(root, 'reports', 'functional', site, runId),
    securityReport: path.join(root, 'results', 'security', site, runId),
  };
}

/** Allocates the next free run id. mkdir without "recursive" makes the claim atomic. */
export function createRun(url: string): RunManifest {
  const site = siteId(url);
  const siteDir = path.join(OUTPUT_ROOT(), 'artifacts', site);
  fs.mkdirSync(siteDir, { recursive: true });
  let n = Math.max(0, ...listRuns(site).map((r) => Number(r.slice(4)))) + 1;
  for (;;) {
    const runId = `run-${String(n).padStart(3, '0')}`;
    try {
      fs.mkdirSync(path.join(siteDir, runId));
      return {
        websiteUrl: url,
        siteId: site,
        runId,
        startTime: new Date().toISOString(),
        stages: {},
        generatedFiles: [],
        counts: {},
        options: { allowFormSubmission: false },
        finalStatus: 'in-progress',
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      n++;
    }
  }
}

export function listRuns(site: string): string[] {
  const dir = path.join(OUTPUT_ROOT(), 'artifacts', site);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^run-\d+$/.test(d)).sort() : [];
}

/** Accepts "example-com/run-001". */
export function loadRun(ref: string): RunManifest {
  const match = /^([a-z0-9-]+)[/\\](run-\d+)$/.exec(ref.trim());
  if (!match) throw new Error(`Run reference "${ref}" must look like example-com/run-001.`);
  const file = path.join(runPaths(match[1], match[2]).artifacts, 'manifest.json');
  if (!fs.existsSync(file)) throw new Error(`No run found at ${file}`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as RunManifest;
}
