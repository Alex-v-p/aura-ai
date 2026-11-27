import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DurableTaskDetail } from '@aura/aura-api-client';
import { AuraToastService, ButtonComponent, ErrorStateComponent, IconButtonComponent, IconComponent, LoadingStateComponent, PillComponent, StatusMessageComponent } from '@aura/shared/ui';
import { TasksStore } from './tasks-store';
import {
  TASK_STEP_WORDS, formatTaskTimestamp, formatTaskWhen, taskDestinations, taskFailure, taskMadeLink, taskPill, taskStatusGroup,
  taskStepPosition, taskSteps, taskStopCopy, taskTitle, type TaskStep,
} from './tasks-presentation';

type LiveBanner = 'reconnecting' | 'paused' | 'catching-up' | null;
const LIVE_COPY: Readonly<Record<Exclude<LiveBanner, null>, { title: string; text: string; tone: 'info' | 'warning' }>> = {
  reconnecting: { title: 'Reconnecting…', text: 'Live updates paused for a moment. What you see may be a few seconds old.', tone: 'info' },
  paused: { title: 'Live updates are paused', text: "Aura refreshes this task by itself until the connection is back. Nothing you need to do.", tone: 'warning' },
  'catching-up': { title: 'Catching up', text: 'Some updates were missed, so Aura is reloading this task.', tone: 'info' },
};
/** Reconnecting shows after 3s without updates (never flashes); paused after 15s. */
export const TASK_RECONNECTING_AFTER_MS = 3000;
export const TASK_PAUSED_AFTER_MS = 15000;
/** A connection counts as back once it has stayed up this long. */
export const TASK_STABLE_CONNECTION_MS = 2000;
const MAX_VISIBLE_STEPS = 5;

/**
 * Body of the task detail drawer (/tasks/:id; a full page on phones): status, plain step
 * timeline, failure reason with next steps, actions by capability, live-update banners and the
 * Advanced disclosure. Stop asks first, so it is raised to the page, which owns the dialog.
 * Boards: W2TaskDetail*, W2TaskFailed*, W2TaskGone*, W2TaskStatesDetail{,2,3}.
 */
@Component({
  selector: 'aura-task-detail',
  standalone: true,
  imports: [RouterLink, ButtonComponent, ErrorStateComponent, IconButtonComponent, IconComponent, LoadingStateComponent, PillComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button auraButton class="phone-back" variant="ghost" size="sm" icon="arrow-left" type="button" (click)="back.emit()">Tasks</button>
    @if (store.signedOut()) {
      <aura-status-message tone="warning" live="assertive" title="Your session ended">
        <p class="notice-text">Sign in again to see your tasks. Nothing was changed.</p>
        <div class="notice-actions"><button auraButton size="sm" type="button" (click)="signIn.emit()">Sign in again</button></div>
      </aura-status-message>
    } @else if (store.detailMissing()) {
      <div class="gone">
        <aura-icon name="search" [size]="24" />
        <h3 id="task-not-found-heading" tabindex="-1">We can't find this task</h3>
        <p>It may have been deleted, or the link is wrong.</p>
        <button auraButton type="button" (click)="back.emit()">Back to Tasks</button>
      </div>
    } @else if (store.detailError() && !store.selected()) {
      <aura-error-state title="We couldn't load this task" message="If it was running, it still is. Nothing was lost." [headingLevel]="3" (retry)="refresh()" />
    } @else if (view(); as v) {
      <div class="status-row">
        <aura-pill [tone]="v.pill.tone">{{ v.pill.label }}</aura-pill>
        @if (v.position) { <span class="meta">{{ v.status === 'failed' ? 'Failed at step' : 'Step' }} {{ v.position.current }} of {{ v.position.total }}</span> }
        @if (v.live) { <aura-pill tone="neutral" class="live-pill">Live</aura-pill> }
      </div>
      @if (v.progress !== null) {
        <div class="progress">
          <div class="bar" role="progressbar" [attr.aria-label]="v.title + ' progress'" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="v.progress"><i [style.width.%]="v.progress"></i></div>
          <span class="meta num">{{ v.progress }}%</span>
        </div>
      }

      @if (liveCopy(); as live) {
        <aura-status-message [tone]="live.tone" [title]="live.title"><p class="notice-text">{{ live.text }}</p></aura-status-message>
      }

      @if (v.failure; as failure) {
        <section class="failure" aria-labelledby="task-failure-heading">
          <h3 id="task-failure-heading" class="failure-title">Couldn't finish: {{ failure.reason }}</h3>
          <p class="failure-text" [class.clamped]="!reasonExpanded() && failure.explanation.length > 180">{{ failure.explanation }}</p>
          @if (failure.explanation.length > 180) {
            <button class="text-toggle" type="button" [attr.aria-expanded]="reasonExpanded()" (click)="reasonExpanded.set(!reasonExpanded())">{{ reasonExpanded() ? 'Show less' : 'Show full reason' }}</button>
          }
          <h4 class="label">What you can do</h4>
          <ol class="fix-steps">@for (step of failure.steps; track step) { <li>{{ step }}</li> }</ol>
        </section>
      }

      @if (v.steps; as steps) {
        <section aria-labelledby="task-steps-heading">
          <h3 id="task-steps-heading" class="label">Steps</h3>
          @if (foldedSteps(steps).length && !stepsExpanded()) {
            <button class="text-toggle" type="button" aria-expanded="false" (click)="stepsExpanded.set(true)">Show {{ foldedSteps(steps).length }} finished steps</button>
          }
          <ol class="timeline" aria-label="Steps">
            @for (step of visibleSteps(steps); track step.label) {
              <li [class]="'step step-' + step.state">
                <span class="mark" aria-hidden="true">
                  @switch (step.state) {
                    @case ('done') { <aura-icon name="check" [size]="14" /> }
                    @case ('failed') { <aura-icon name="x" [size]="14" /> }
                    @case ('stopped') { <aura-icon name="stop" [size]="12" /> }
                    @default { <i></i> }
                  }
                </span>
                <span class="step-text"><span class="sr-only">{{ stepWord(step) }}: </span>{{ step.label }}</span>
              </li>
            }
          </ol>
        </section>
      }

      @if (retryRefused()) {
        <aura-status-message tone="warning" title="Couldn't try again" live="assertive">
          <p class="notice-text">Aura can't repeat this task. Start it again from where it began.</p>
        </aura-status-message>
      } @else if (retryUnknown()) {
        <aura-status-message tone="warning" title="We're not sure it started again" live="assertive">
          <p class="notice-text" id="task-command-blocked">Refresh to check before trying again.</p>
          <div class="notice-actions"><button auraButton size="sm" type="button" icon="refresh" (click)="refresh()">Refresh</button></div>
        </aura-status-message>
      } @else if (stopUnknown()) {
        <aura-status-message tone="warning" title="We're not sure the task stopped" live="assertive">
          <p class="notice-text" id="task-command-blocked">Refresh to check before trying again.</p>
          <div class="notice-actions"><button auraButton size="sm" type="button" icon="refresh" (click)="refresh()">Refresh</button></div>
        </aura-status-message>
      }

      <div class="actions">
        @if (v.status === 'failed') {
          @if (v.failure?.fix?.kind === 'upload') {
            <a auraButton variant="primary" icon="upload" routerLink="/documents">Upload a new copy</a>
          } @else if (fixLink(v); as fix) {
            <a auraButton variant="primary" [routerLink]="fix.commands">{{ fix.label }}</a>
          }
          @if (v.canRetry) {
            <button auraButton type="button" [variant]="v.retryPrimary ? 'primary' : 'secondary'" icon="refresh" [disabled]="store.saving() || retryRefused() || commandBlocked()" [busy]="retrying()"
              [attr.aria-describedby]="commandBlocked() ? 'task-command-blocked' : v.retryNote ? 'task-retry-why' : null" (click)="retry()">{{ retrying() ? 'Starting again…' : 'Try again' }}</button>
          }
          @if (v.destinations.open; as open) { <a auraButton [variant]="v.retryPrimary ? 'secondary' : 'ghost'" [routerLink]="open.commands">{{ open.label }}</a> }
        } @else {
          @if (v.status === 'waiting') { <a auraButton variant="secondary" routerLink="/approvals">Review in Needs you</a> }
          @if (v.destinations.open; as open) { <a auraButton variant="secondary" [routerLink]="open.commands">{{ open.label }}</a> }
          @if (v.made; as made) { <a auraButton variant="secondary" [routerLink]="made.commands">{{ made.label }}</a> }
          @if (v.canStop) { <button auraButton type="button" variant="ghost" icon="stop" [disabled]="store.saving() || commandBlocked()" [attr.aria-describedby]="commandBlocked() ? 'task-command-blocked' : null" (click)="stopRequested.emit()">Stop task</button> }
        }
      </div>
      @if (v.status === 'failed' && v.retryNote && v.canRetry) { <p class="hint" id="task-retry-why">{{ v.retryNote }}</p> }
      @if (v.canStop) { <p class="hint">{{ v.stopHint }}</p> }
      @if (v.status === 'canceled') { <p class="hint">Stopped {{ v.updatedWhen }}.</p> }
      @if (v.destinations.note; as note) {
        <p class="source-note">{{ note.text }}@if (note.link; as link) { <a [routerLink]="link.commands">{{ link.label }}</a> }</p>
      }

      <details class="advanced">
        <summary>Advanced</summary>
        <dl>
          <div><dt>Task id</dt><dd><code>{{ v.detail.id }}</code><button auraIconButton size="sm" icon="copy" type="button" aria-label="Copy task id" (click)="copy(v.detail.id, 'Task id copied.')"></button></dd></div>
          <div><dt>From</dt><dd><code>{{ v.detail.sourceKind }}</code><br><code>{{ v.detail.sourceId }}</code><button auraIconButton size="sm" icon="copy" type="button" aria-label="Copy source id" (click)="copy(v.detail.sourceId, 'Source id copied.')"></button></dd></div>
          <div><dt>Status</dt><dd><code>{{ v.detail.status }} · source: {{ v.detail.sourceStatus }}</code></dd></div>
          <div><dt>Outcome</dt><dd><code>{{ v.detail.sourceOutcome || 'pending' }}</code></dd></div>
          @if (v.detail.failureClass) { <div><dt>Reason code</dt><dd><code>{{ v.detail.failureClass }}</code></dd></div> }
          @if (v.detail.recoveryAction) { <div><dt>Suggested fix</dt><dd>{{ v.detail.recoveryAction }}</dd></div> }
          @if (v.detail.stage) { <div><dt>Stage</dt><dd><code>{{ v.detail.stage }}</code></dd></div> }
          <div><dt>Version</dt><dd><code>{{ v.detail.sourceVersion }}</code></dd></div>
          <div><dt>Created</dt><dd>{{ v.created }}</dd></div>
          <div><dt>Updated</dt><dd>{{ v.updated }}</dd></div>
        </dl>
        <p class="hint">For support. You don't need these to use Aura.</p>
      </details>
    } @else {
      <aura-loading-state label="Loading task" skeleton="text" [count]="4" />
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .phone-back { align-self: flex-start; display: none; }
    .status-row { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .meta { color: var(--text-muted); font: var(--text-meta); }
    .num { font-variant-numeric: tabular-nums; }
    .progress { align-items: center; display: flex; gap: var(--space-2); }
    .bar { background: var(--surface-sunken); border-radius: 999px; flex: 1 1 auto; height: 6px; overflow: hidden; }
    .bar i { background: var(--info); border-radius: inherit; display: block; height: 100%; }
    .notice-text { margin: 2px 0 0; }
    .notice-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
    .label { color: var(--text-muted); font: var(--text-nav-section); letter-spacing: .03em; margin: 0 0 var(--space-2); text-transform: uppercase; }
    .failure { background: var(--danger-surface); border-radius: var(--r-md); color: var(--danger-text); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); }
    .failure-title { font: var(--text-label); font-size: .9375rem; margin: 0; overflow-wrap: anywhere; }
    .failure-text { margin: 0; overflow-wrap: anywhere; }
    .failure-text.clamped { -webkit-box-orient: vertical; display: -webkit-box; -webkit-line-clamp: 3; overflow: hidden; }
    .failure .label { color: inherit; margin: var(--space-2) 0 0; }
    .fix-steps { margin: 0; padding-left: 1.25rem; }
    .fix-steps li + li { margin-top: var(--space-1); }
    .text-toggle { align-self: flex-start; background: none; border: 0; border-radius: 4px; color: var(--accent-text); cursor: pointer; font: var(--text-label); font-size: .8125rem; min-height: 32px; padding: 0; text-decoration: underline; }
    .timeline { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .step { align-items: flex-start; display: grid; gap: var(--space-3); grid-template-columns: 24px minmax(0, 1fr); padding-bottom: var(--space-3); position: relative; }
    .step:not(:last-child)::before { background: var(--border); bottom: 2px; content: ''; left: 11px; position: absolute; top: 26px; width: 2px; }
    .step-done:not(:last-child)::before { background: var(--success); }
    .step:last-child { padding-bottom: 0; }
    .mark { align-items: center; border: 2px solid var(--border); border-radius: 999px; box-sizing: border-box; color: var(--text-muted); display: inline-flex; height: 24px; justify-content: center; width: 24px; }
    .step-done .mark { background: var(--success-surface); border-color: var(--success); color: var(--success-text); }
    .step-now .mark { border-color: var(--info); }
    .step-now .mark i { background: var(--info); border-radius: 999px; display: block; height: 8px; width: 8px; }
    .step-failed .mark { background: var(--danger-surface); border-color: var(--danger); color: var(--danger-text); }
    .step-stopped .mark { background: var(--surface-sunken); border-color: var(--control-border); color: var(--text); }
    .step-text { font: var(--text-label); padding-top: 2px; overflow-wrap: anywhere; }
    .step-todo .step-text { color: var(--text-muted); font-weight: 500; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .hint, .source-note { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .source-note a { color: var(--accent-text); margin-left: var(--space-2); }
    .gone { align-items: flex-start; display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4) 0; }
    .gone h3 { font: var(--text-card-title); margin: 0; }
    .gone p { color: var(--text-muted); margin: 0 0 var(--space-2); }
    .gone h3:focus { outline: none; }
    .gone h3:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .advanced summary { border-radius: 4px; cursor: pointer; font: var(--text-label); min-height: 32px; display: flex; align-items: center; }
    .advanced dl { display: grid; gap: var(--space-3); margin: var(--space-3) 0; }
    .advanced dt { color: var(--text-muted); font: var(--text-meta); }
    .advanced dd { align-items: flex-start; display: flex; flex-wrap: wrap; gap: 0 var(--space-2); margin: 2px 0 0; overflow-wrap: anywhere; word-break: break-word; }
    .advanced code { font-family: var(--font-mono); font-size: .8125rem; min-width: 0; overflow-wrap: anywhere; word-break: break-all; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      .phone-back { display: inline-flex; }
      .actions > * { min-height: 44px; }
      .advanced summary, .text-toggle { min-height: 44px; }
    }
    @media (forced-colors: active) { .bar, .mark { border: 1px solid CanvasText; } }
  `],
})
export class TaskDetailComponent {
  readonly store = inject(TasksStore);
  private readonly toasts = inject(AuraToastService);
  /** The task id in the URL, used to load again after an error. */
  @Input() taskId: string | null = null;
  @Output() readonly stopRequested = new EventEmitter<void>();
  @Output() readonly back = new EventEmitter<void>();
  @Output() readonly signIn = new EventEmitter<void>();

  readonly stepsExpanded = signal(false);
  readonly reasonExpanded = signal(false);
  private readonly liveBanner = signal<LiveBanner>(null);
  private disconnectedSince: number | null = null;

  readonly retrying = computed(() => this.store.saving() && this.store.commandKind() === 'retry');
  readonly retryRefused = computed(() => this.store.commandKind() === 'retry' && this.store.commandState() === 'rejected');
  readonly retryUnknown = computed(() => this.store.commandKind() === 'retry' && this.store.commandState() === 'unknown' && !this.store.saving());
  /** After an unclear outcome, Stop and Try again wait for Refresh instead of doing nothing. */
  readonly commandBlocked = computed(() => this.store.commandState() === 'unknown' && !this.store.saving());
  readonly stopUnknown = computed(() => this.store.commandKind() === 'cancel' && this.store.commandState() === 'unknown' && !this.store.saving());

  readonly view = computed(() => {
    const detail = this.store.selected();
    if (!detail) return null;
    // Try again turns the pill back to Running straight away (TASK-08).
    const status = this.retrying() ? 'running' : detail.status;
    const shown: DurableTaskDetail = { ...detail, status };
    const group = taskStatusGroup(status);
    const failure = status === 'failed' ? taskFailure(detail) : null;
    const retryPrimary = !!failure && !failure.fix && failure.retryHelps;
    return {
      detail, status, title: taskTitle(detail),
      pill: taskPill(status),
      position: taskStepPosition(shown),
      progress: group === 'running' && detail.progress !== null ? Math.round(Math.min(1, Math.max(0, detail.progress)) * 100) : null,
      live: group === 'running' && this.store.streamState() === 'connected',
      steps: taskSteps(shown),
      failure, retryPrimary, retryNote: failure && !retryPrimary ? failure.retryNote : null,
      canRetry: detail.capabilities.canRetry,
      canStop: group === 'running' && detail.capabilities.canCancel,
      stopHint: taskStopCopy(detail).hint,
      destinations: taskDestinations(detail),
      made: status === 'completed' ? taskMadeLink(detail) : null,
      updatedWhen: formatTaskWhen(detail.updatedAt),
      created: formatTaskTimestamp(detail.createdAt), updated: formatTaskTimestamp(detail.updatedAt),
    };
  });

  /** Banner copy only while the task is still going; finished tasks don't need live updates. */
  readonly liveCopy = computed(() => {
    const banner = this.liveBanner();
    const view = this.view();
    return banner && view && taskStatusGroup(view.status) === 'running' ? LIVE_COPY[banner] : null;
  });

  constructor() {
    // A reconnect that drops again at once (the stream retries with backoff) must not reset the
    // clock, so the outage counts from the first drop until a connection stays up for a while.
    effect((onCleanup) => {
      const state = this.store.streamState();
      const timers: ReturnType<typeof setTimeout>[] = [];
      const later = (ms: number, run: () => void) => timers.push(setTimeout(run, Math.max(0, ms)));
      if (state === 'gap' || state === 'malformed') this.liveBanner.set('catching-up');
      else if (state === 'disconnected') {
        const since = this.disconnectedSince ?? Date.now();
        this.disconnectedSince = since;
        const elapsed = Date.now() - since;
        if (elapsed < TASK_PAUSED_AFTER_MS) {
          if (elapsed < TASK_RECONNECTING_AFTER_MS) later(TASK_RECONNECTING_AFTER_MS - elapsed, () => this.liveBanner.set('reconnecting'));
          later(TASK_PAUSED_AFTER_MS - elapsed, () => this.liveBanner.set('paused'));
        } else this.liveBanner.set('paused');
      } else if (state === 'connected' && this.disconnectedSince !== null) {
        later(TASK_STABLE_CONNECTION_MS, () => { this.disconnectedSince = null; this.liveBanner.set(null); });
      } else {
        this.disconnectedSince = null;
        this.liveBanner.set(null);
      }
      onCleanup(() => timers.forEach((timer) => clearTimeout(timer)));
    });
  }

  fixLink(view: NonNullable<ReturnType<TaskDetailComponent['view']>>): { label: string; commands: readonly string[] } | null {
    const fix = view.failure?.fix;
    return fix && fix.kind === 'link' ? fix.link : null;
  }

  foldedSteps(steps: readonly TaskStep[]): readonly TaskStep[] {
    if (steps.length <= MAX_VISIBLE_STEPS) return [];
    const done = steps.filter((step) => step.state === 'done');
    return done.length > 1 ? done : [];
  }

  visibleSteps(steps: readonly TaskStep[]): readonly TaskStep[] {
    const folded = this.stepsExpanded() ? [] : this.foldedSteps(steps);
    return folded.length ? steps.filter((step) => !folded.includes(step)) : steps;
  }

  stepWord(step: TaskStep): string { return TASK_STEP_WORDS[step.state]; }

  async retry(): Promise<void> {
    await this.store.retry();
    if (this.store.commandKind() !== 'retry') return;
    const state = this.store.commandState();
    if (state === 'accepted' || state === 'idle') this.toasts.show({ message: 'Trying again.' });
  }

  refresh(): void {
    const target = this.store.selected()?.id ?? this.taskId;
    if (target) void this.store.loadDetail(target);
  }

  async copy(value: string, done: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      this.toasts.show({ message: done, durationMs: 3000 });
    } catch {
      this.toasts.show({ message: "Couldn't copy. Select the text and copy it yourself.", tone: 'danger' });
    }
  }

}
