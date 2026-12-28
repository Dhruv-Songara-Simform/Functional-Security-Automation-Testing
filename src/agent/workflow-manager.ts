import type { StageName } from '../types';
import { BlockedError, errorMessage } from '../utils/error-handler';
import type { Logger } from '../utils/logger';
import type { WorkflowState } from './workflow-state';

export interface Stage {
  name: StageName;
  /** Number and text shown to the tester. Consecutive stages may share one. */
  step: number;
  label: string;
  /** Stages whose output this one reads. */
  needs: StageName[];
  /** Runs even when it completed earlier, because its effect does not survive the process. */
  always?: boolean;
  run(): Promise<string | void>;
}

export const TOTAL_STEPS = 10;

/** Runs stages in order, records every result, and decides what can be reused or has to be blocked. */
export class WorkflowManager {
  private readonly fresh = new Set<StageName>();
  private lastStep = 0;

  constructor(
    private readonly state: WorkflowState,
    private readonly log: Logger,
  ) {}

  async run(stages: Stage[], only?: StageName[]): Promise<void> {
    for (const stage of stages) {
      if (only && !only.includes(stage.name) && !(stage.always && stage.name === 'initialize')) continue;
      const unmet = stage.needs.filter((n) => this.state.statusOf(n) !== 'completed');
      const reusable = !only && !stage.always && this.state.statusOf(stage.name) === 'completed' && !stage.needs.some((n) => this.fresh.has(n));
      this.announce(stage, reusable);
      if (reusable) continue;
      if (unmet.length) {
        this.state.finish(stage.name, 'blocked', `depends on: ${unmet.join(', ')}`);
        this.log.debug(`${stage.name} blocked, depends on ${unmet.join(', ')}`);
        continue;
      }
      this.state.begin(stage.name);
      try {
        const detail = await stage.run();
        // Re-creating the browser session does not make earlier results stale.
        if (!stage.always) this.fresh.add(stage.name);
        this.state.finish(stage.name, 'completed', detail ?? undefined);
        if (detail) this.log.detail(detail);
      } catch (e) {
        const blocked = e instanceof BlockedError;
        const message = errorMessage(e);
        this.state.finish(stage.name, blocked ? 'blocked' : 'failed', message.split('\n')[0]);
        this.log.warn(`${blocked ? 'Blocked' : 'Failed'}: ${message}`);
        if (!blocked && e instanceof Error && e.stack) this.log.debug(e.stack);
      }
    }
  }

  private announce(stage: Stage, reused: boolean): void {
    if (stage.step === this.lastStep) return;
    this.lastStep = stage.step;
    this.log.info(`[${stage.step}/${TOTAL_STEPS}] ${stage.label}...${reused ? ' already done' : ''}`);
  }
}
