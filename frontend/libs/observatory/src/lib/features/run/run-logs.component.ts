import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ButtonComponent, IconComponent, SkeletonComponent } from '@aura/shared/ui';
import { ObsRunContext } from './run-context';
import { logEventValue, logLevelIcon, logLevelWord, logPartialNote, preciseClock } from './run-details.utils';
import { offsetLabel } from './run-wording';

/** Details › Logs (OBS-P-18): the run's events from getRunLog, or an honest "Not collected yet". */
@Component({
  selector: 'obs-run-logs',
  standalone: true,
  imports: [ButtonComponent, IconComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="logs" aria-labelledby="run-logs-title">
      <h3 id="run-logs-title">Logs</h3>
      @switch (view()) {
        @case ('loading') {
          <div role="status" aria-busy="true"><span class="sr-only">Loading the logs</span><aura-skeleton variant="row" [count]="3" /></div>
        }
        @case ('error') {
          <p class="error" role="alert">
            Couldn't load the logs.
            <button auraButton size="sm" type="button" (click)="ctx.loadLog()">Try again</button>
          </p>
        }
        @case ('empty') {
          <p class="value">Not collected yet</p>
          <p class="muted">Needs backend work: Aura doesn't send log lines to the Observatory yet.</p>
        }
        @default {
          @if (ctx.failure(); as failure) {
            <p class="failure">
              <aura-icon name="circle-x" [size]="16" />
              <span><strong>What happened:</strong> {{ failure.errorSummary }} ({{ failure.componentId }} · {{ failure.operation }}, at {{ offset(failure.at) }})</span>
            </p>
          }
          <div class="events-box" role="region" aria-label="Log events, scrollable" tabindex="0">
          <ol class="events">
            @for (event of events(); track event.observationId) {
              <li [class]="'level-' + event.level">
                <span class="level">
                  <aura-icon [name]="levelIcon(event.level)" [size]="16" />
                  {{ levelWord(event.level) }}
                </span>
                <time [attr.datetime]="event.at">{{ clock(event.at) }}</time>
                <span class="what">
                  <span class="where">{{ event.componentId }} · {{ event.operation }}</span>
                  <span class="muted">{{ eventValue(event) }}@if (event.errorSummary) { · {{ event.errorSummary }} }@if (event.dependency) { · uses {{ event.dependency }} }</span>
                </span>
              </li>
            }
          </ol>
          </div>
          @if (log()?.partial) {
            <p class="muted">{{ partialNote() }}</p>
          }
        }
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .logs { display: grid; gap: var(--space-2); }
    h3 { font: var(--text-card-title); margin: 0; }
    p { margin: 0; }
    .value { font: var(--text-label); }
    .muted { color: var(--text-muted); font: var(--text-meta); }
    .error { align-items: center; color: var(--danger-text); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-2); }
    .failure { align-items: flex-start; color: var(--danger-text); display: flex; gap: var(--space-2); }
    .failure span { color: var(--text); overflow-wrap: anywhere; }
    .events-box { border: 1px solid var(--border); border-radius: var(--r-md); max-height: 24rem; overflow: auto; }
    .events { list-style: none; margin: 0; padding: 0; }
    .events li { align-items: baseline; display: grid; gap: var(--space-1) var(--space-3); grid-template-columns: 6rem 7.5rem minmax(0, 1fr); padding: var(--space-2) var(--space-3); }
    .events li + li { border-top: 1px solid var(--border); }
    .level { align-items: center; display: inline-flex; font: var(--text-meta); font-weight: 600; gap: var(--space-1); }
    .level-error .level { color: var(--danger-text); }
    .level-warning .level { color: var(--warning-text); }
    time { color: var(--text-muted); font-family: var(--font-mono); font-size: 12px; }
    .what { display: grid; gap: 2px; min-width: 0; }
    .where { font: var(--text-meta); font-weight: 600; overflow-wrap: anywhere; }
    @media (max-width: 760px) {
      .events li { grid-template-columns: auto minmax(0, 1fr); }
      .what { grid-column: 1 / -1; }
    }
  `],
})
export class ObsRunLogsComponent {
  protected readonly ctx = inject(ObsRunContext);
  protected readonly log = computed(() => this.ctx.log().log);
  protected readonly events = computed(() => this.log()?.events ?? []);
  protected readonly view = computed<'loading' | 'error' | 'empty' | 'events'>(() => {
    const state = this.ctx.log();
    if (state.log && (state.log.events.length || state.log.failure)) return 'events';
    if (state.state === 'loading' || state.state === 'idle') return 'loading';
    if (state.state === 'error' && state.error) return 'error';
    return 'empty';
  });
  protected readonly partialNote = computed(() => logPartialNote(this.events().length, this.log()?.eventCount ?? this.events().length));

  protected readonly levelWord = logLevelWord;
  protected readonly levelIcon = logLevelIcon;
  protected readonly eventValue = logEventValue;
  protected readonly clock = preciseClock;

  protected offset(at: string): string {
    const started = this.ctx.detail()?.startedAt;
    return started ? offsetLabel(at, started) : preciseClock(at);
  }
}
