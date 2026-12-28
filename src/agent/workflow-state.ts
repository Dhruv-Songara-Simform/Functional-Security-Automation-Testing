import type { ArtifactManager } from '../storage/artifact-manager';
import type { RunManifest, StageName, StageStatus } from '../types';

/** Persists progress to manifest.json after every change, which is what makes runs resumable. */
export class WorkflowState {
  constructor(
    readonly manifest: RunManifest,
    private readonly artifacts: ArtifactManager,
  ) {}

  save(): void {
    this.artifacts.writeJson('manifest.json', this.manifest);
  }

  begin(stage: StageName): void {
    this.manifest.currentStage = stage;
    this.manifest.finalStatus = 'in-progress';
    delete this.manifest.endTime;
    this.save();
  }

  finish(stage: StageName, status: StageStatus, detail?: string): void {
    this.manifest.stages[stage] = { status, at: new Date().toISOString(), ...(detail && { detail }) };
    this.manifest.generatedFiles = this.artifacts.list().filter((f) => f !== 'manifest.json');
    this.save();
  }

  count(values: Record<string, number>): void {
    Object.assign(this.manifest.counts, values);
  }

  statusOf(stage: StageName): StageStatus | undefined {
    return this.manifest.stages[stage]?.status;
  }

  /** "completed" is only possible when every stage genuinely completed. */
  conclude(allStages: readonly StageName[]): RunManifest['finalStatus'] {
    const statuses = allStages.map((s) => this.statusOf(s));
    this.manifest.finalStatus = statuses.includes('failed') ? 'failed' : statuses.every((s) => s === 'completed') ? 'completed' : statuses.includes(undefined) ? 'in-progress' : 'completed-with-blocked-stages';
    this.manifest.endTime = new Date().toISOString();
    delete this.manifest.currentStage;
    this.save();
    return this.manifest.finalStatus;
  }
}
