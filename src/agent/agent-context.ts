import { loadEnvironment } from '../../config/environment.config';
import { BrowserSessionManager } from '../browser/browser-session-manager';
import type { AgentOptions } from '../cli/options';
import type { Prompter } from '../cli/prompter';
import { ArtifactManager } from '../storage/artifact-manager';
import { EvidenceManager } from '../storage/evidence-manager';
import { runPaths, type RunPaths } from '../storage/run-manager';
import type { RunManifest } from '../types';
import { Logger } from '../utils/logger';
import { registerCredentials, type Credentials } from '../utils/secrets-manager';
import { WorkflowState } from './workflow-state';

/** Everything the stages of one run share. Credentials exist here only, in memory. */
export class AgentContext {
  readonly paths: RunPaths;
  readonly artifacts: ArtifactManager;
  readonly evidence: EvidenceManager;
  readonly state: WorkflowState;
  readonly session: BrowserSessionManager;
  readonly env = loadEnvironment();
  credentials?: Credentials;
  readonly secondCredentials?: Credentials;
  signedIn = false;

  constructor(
    readonly manifest: RunManifest,
    readonly options: AgentOptions,
    readonly prompter: Prompter,
    readonly log = new Logger(),
  ) {
    this.paths = runPaths(manifest.siteId, manifest.runId);
    this.artifacts = new ArtifactManager(this.paths.artifacts);
    this.evidence = new EvidenceManager(this.artifacts);
    this.state = new WorkflowState(manifest, this.artifacts);
    this.session = new BrowserSessionManager(log, options.headed ?? this.env.AGENT_HEADED);
    log.attachFile(this.artifacts.path('logs', 'agent.log'));
    const { AGENT_TEST_USERNAME: u, AGENT_TEST_PASSWORD: p, AGENT_SECOND_USERNAME: u2, AGENT_SECOND_PASSWORD: p2 } = this.env;
    if (u && p) this.credentials = registerCredentials({ username: u, password: p });
    if (u2 && p2) this.secondCredentials = registerCredentials({ username: u2, password: p2 });
  }
}
