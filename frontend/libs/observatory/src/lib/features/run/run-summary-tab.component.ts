import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { ObsRunContext } from './run-context';
import { failingStage } from './run-records';
import { partOfAuraLabel } from './run-page.utils';
import { offsetLabel, runStory } from './run-wording';

/** Run page › What happened (OBS-P-12): plain story, where it went wrong, key facts. */
@Component({
  selector: 'obs-run-summary-tab',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ctx.detail(); as run) {
      <section class="story" aria-labelledby="run-story-title">
        <h2 id="run-story-title">{{ running() ? 'What happened so far' : 'What happened' }}</h2>
        @for (line of story(); track $index) {
          <p>{{ line }}</p>
        }
        @if (run.status === 'failed') {
          <p class="related">
            <aura-icon name="bell" [size]="16" />
            <span>Related alerts may be listed under <a routerLink="/problems/alerts">Alerts</a>.</span>
          </p>
        }
      </section>

      @if (wentWrong(); as wrong) {
        <section class="wrong" aria-labelledby="run-wrong-title">
          <div class="wrong-head">
            <h3 id="run-wrong-title">Where it went wrong</h3>
            <a [routerLink]="['steps']">See all steps</a>
          </div>
          <p class="wrong-stage">
            <aura-icon name="circle-x" [size]="18" />
            <strong>{{ wrong.label }}</strong>@if (wrong.after) {<span>, after {{ wrong.after }}</span>}
          </p>
          <p class="muted">Step {{ wrong.position }} of {{ wrong.total }}.@if (wrong.before) { The steps before it took {{ wrong.before }} together.}</p>
        </section>
      }

      <dl class="facts">
        <div><dt>Total time</dt><dd>{{ took() }}</dd></div>
        <div><dt>Part of Aura</dt><dd>{{ partOfAura() }}</dd></div>
        <div><dt>Model</dt><dd>{{ run.model ?? 'Not recorded' }}</dd></div>
        <div><dt>Deployment</dt><dd class="mono">{{ run.deploymentId }}</dd></div>
      </dl>

      @if (replayLink(); as replay) {
        <p class="replay-note">
          <aura-icon name="history" [size]="16" />
          <a [routerLink]="replay.path" [queryParams]="replay.queryParams">Replay this chat</a>
          <span class="muted">Step through every turn of the chat this run belongs to.</span>
        </p>
      }

      @if (noGoodRun()) {
        <p class="muted compare-note">
          No recent good run with the same model and part of Aura.
          <a routerLink="/more/compare" [queryParams]="{ left: run.runId }">Choose both runs yourself</a>
        </p>
      }
    }
  `,
  styles: [`
    :host { display: grid; gap: var(--space-6); padding-top: var(--space-6); }
    h2 { font: var(--text-section); margin: 0 0 var(--space-2); }
    h3 { font: var(--text-card-title); margin: 0; }
    p { margin: 0; }
    .story { display: grid; gap: var(--space-2); max-width: 70ch; }
    .related { align-items: center; color: var(--text-muted); display: flex; flex-wrap: wrap; gap: var(--space-2); font: var(--text-meta); }
    a { color: var(--accent-text); }
    .wrong {
      background: var(--danger-surface); border: 1px solid var(--border); border-left: 4px solid var(--danger-text);
      border-radius: var(--r-md); display: grid; gap: var(--space-2); padding: var(--space-4);
    }
    .wrong-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    .wrong-head a { align-items: center; display: inline-flex; font: var(--text-label); min-height: 24px; }
    .wrong-stage { align-items: center; color: var(--danger-text); display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .wrong-stage strong { color: var(--text); }
    .wrong-stage span { color: var(--text); }
    .muted { color: var(--text-muted); font: var(--text-meta); }
    .facts { display: grid; gap: var(--space-3) var(--space-6); grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); margin: 0; }
    .facts div { min-width: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { font: var(--text-label); margin: var(--space-1) 0 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); font-weight: 500; }
    .compare-note a { margin-left: var(--space-1); }
    .replay-note { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); }
    .replay-note aura-icon { color: var(--text-muted); }
    .replay-note a { align-items: center; display: inline-flex; font: var(--text-label); min-height: 24px; }
    @media (max-width: 760px) {
      .wrong-head a, .compare-note a, .replay-note a { min-height: 44px; }
    }
  `],
})
export class ObsRunSummaryTabComponent {
  protected readonly ctx = inject(ObsRunContext);

  protected readonly running = computed(() => {
    const status = this.ctx.detail()?.status;
    return status === 'running' || status === 'queued';
  });
  protected readonly failed = computed(() => failingStage(this.ctx.stages()));
  protected readonly story = computed(() => {
    const run = this.ctx.detail();
    if (!run) return [];
    return runStory({ run, failure: this.ctx.failure(), failedStage: this.failed()?.label ?? null, inspection: this.ctx.inspection() });
  });
  protected readonly took = computed(() => {
    const run = this.ctx.detail();
    return run ? formatDurationMs(run.durationMs) : '';
  });
  protected readonly partOfAura = computed(() => partOfAuraLabel(this.ctx.detail()?.componentIds ?? []));
  protected readonly wentWrong = computed(() => {
    const run = this.ctx.detail();
    const stage = this.failed();
    if (!run || run.status !== 'failed' || !stage) return null;
    const stages = this.ctx.stages();
    const index = stages.findIndex((item) => item.key === stage.key);
    const failure = this.ctx.failure();
    const offset = failure ? offsetLabel(failure.at, run.startedAt) : null;
    const after = offset && offset.startsWith('+') ? `${offset.slice(1)}${run.durationMs !== null ? ` of ${formatDurationMs(run.durationMs)}` : ''}` : null;
    const firstStart = stage.firstStartedAt ? Date.parse(stage.firstStartedAt) - Date.parse(run.startedAt) : Number.NaN;
    return {
      label: stage.label,
      after,
      position: index + 1,
      total: stages.length,
      before: index > 0 && Number.isFinite(firstStart) && firstStart >= 0 ? formatDurationMs(firstStart) : null,
    };
  });
  /** "Replay this chat" when the run log names its chat; nothing otherwise. */
  protected readonly replayLink = computed(() => {
    const conversationId = this.ctx.log().log?.conversationId ?? null;
    const runId = this.ctx.runId();
    if (!conversationId) return null;
    return { path: ['/more/replay', conversationId], queryParams: runId ? { run: runId } : {} };
  });
  protected readonly noGoodRun = computed(() => {
    const run = this.ctx.detail();
    if (!run || run.status === 'succeeded' || run.status === 'running' || run.status === 'queued') return false;
    return this.ctx.goodRun() === null;
  });
}
