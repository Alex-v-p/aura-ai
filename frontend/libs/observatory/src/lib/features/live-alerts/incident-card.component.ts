import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { IncidentState } from '@aura/observatory-api-client';
import { AuraInputDirective, ButtonComponent, CardComponent, IconComponent, PillComponent } from '@aura/shared/ui';
import { INCIDENT_STEPS, incidentStateLabel, type IncidentCard, type IncidentMove } from './live-alerts.view-model';

/** One incident: title, status with a progress line, impact, linked alerts and "Move to". */
@Component({
  selector: 'obs-incident-card',
  standalone: true,
  imports: [RouterLink, AuraInputDirective, ButtonComponent, CardComponent, IconComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cardState(); as c) {
    <aura-card>
      <article class="incident" [attr.aria-labelledby]="titleId()">
        <div class="head">
          <h3 class="title" [id]="titleId()" tabindex="-1">{{ c.title }}</h3>
          <div class="pills">
            @if (showNew()) { <aura-pill tone="accent" [dot]="false">New</aura-pill> }
            <aura-pill [tone]="c.severityTone">{{ c.severity }}</aura-pill>
            <aura-pill [tone]="c.stateTone">{{ c.state }}</aura-pill>
          </div>
        </div>

        <p class="meta">
          {{ c.opened }}@if (c.linkedAlerts.length) {:
            @for (alert of c.linkedAlerts; track alert.id; let last = $last) {
              <a routerLink="/problems/alerts" queryParamsHandling="preserve" [state]="{ highlightAlert: alert.id }">{{ alert.name }}</a>@if (!last) {, }
            }
          }
        </p>

        <ol class="steps" [attr.aria-label]="'Status: ' + c.state">
          @for (step of steps; track step; let i = $index) {
            <li [class.done]="i < c.stepIndex" [class.current]="i === c.stepIndex" [attr.aria-current]="i === c.stepIndex ? 'step' : null">
              @if (i < c.stepIndex) { <aura-icon class="step-icon" name="check" [size]="14" /> }
              {{ stateLabel(step) }}
              @if (i < c.stepIndex) { <span class="sr-only">, done</span> }
              @if (i === c.stepIndex) { <span class="sr-only">, current step</span> }
            </li>
          }
        </ol>

        <p class="impact"><span class="label">Impact:</span> {{ c.impact }}</p>

        @if (c.terminal) {
          <p class="terminal" role="status">Closed. No further changes.</p>
        } @else {
          <div class="move">
            <label class="move-label" [for]="selectId()">Move to</label>
            <select auraInput class="move-select" [id]="selectId()" [disabled]="isBusy()" (change)="pick($event)">
              @for (move of c.moves; track move.state) {
                <option [value]="move.state" [selected]="move.state === selected()">{{ move.label }}</option>
              }
            </select>
            <button auraButton type="button" size="sm" [busy]="isBusy()" [disabled]="isBusy() || isDisabled()" (click)="submit()">
              {{ isBusy() ? 'Changing…' : 'Change status' }}
            </button>
          </div>
          @if (errorText(); as message) {
            <p class="error" role="alert">{{ message }}</p>
          }
        }

        <details class="advanced">
          <summary>Advanced</summary>
          <p class="mono">Incident {{ c.id }} · version {{ c.incident.incidentVersion }} · raw state {{ c.incident.state }}</p>
          <p class="aura-meta">Moves are recorded. Only Closed is final.</p>
        </details>
      </article>
    </aura-card>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .incident { display: grid; gap: var(--space-3); min-width: 0; }
    .head { align-items: flex-start; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    .title { font: var(--text-card-title); margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .title:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .pills { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .meta a { color: var(--accent-text); }
    .steps { display: grid; gap: var(--space-1); grid-template-columns: repeat(5, minmax(0, 1fr)); list-style: none; margin: 0; padding: 0; }
    .steps li {
      border-top: 4px solid var(--surface-sunken); color: var(--text-muted); font: var(--text-meta);
      overflow-wrap: anywhere; padding-top: var(--space-1);
    }
    .steps li.done { border-top-color: var(--accent); }
    .step-icon { color: var(--accent-text); margin-right: 2px; vertical-align: -2px; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    .steps li.current { border-top-color: var(--accent); color: var(--text); font-weight: 600; }
    .impact { font: var(--text-meta); margin: 0; }
    .impact .label { color: var(--text-muted); }
    .move { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); }
    .move-label { font: var(--text-label); }
    .move-select { max-width: 260px; width: auto; }
    .terminal { border-left: 3px solid var(--border); color: var(--text-muted); font: var(--text-meta); margin: 0; padding-left: var(--space-3); }
    .error { background: var(--danger-surface); border-radius: var(--r-sm); color: var(--danger-text); font: var(--text-meta); margin: 0; padding: var(--space-2) var(--space-3); }
    .advanced summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced p { margin: var(--space-1) 0 0; }
    .mono { font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    @media (max-width: 480px) { .steps { grid-template-columns: repeat(5, minmax(56px, 1fr)); overflow-x: auto; } }
    @media (forced-colors: active) { .steps li.current, .steps li.done { border-top-color: Highlight; } }
  `],
})
export class ObsIncidentCardComponent {
  // Decorator inputs/outputs (not input()/output()): the vitest JIT setup only sees decorator metadata.
  readonly cardState = signal<IncidentCard | null>(null);
  readonly isBusy = signal(false);
  /** Another change is saving somewhere on the page. */
  readonly isDisabled = signal(false);
  readonly errorText = signal<string | null>(null);
  readonly showNew = signal(false);
  @Input({ required: true }) set card(value: IncidentCard) { this.cardState.set(value); }
  @Input() set busy(value: boolean) { this.isBusy.set(value); }
  @Input() set disabled(value: boolean) { this.isDisabled.set(value); }
  @Input() set error(value: string | null) { this.errorText.set(value); }
  @Input() set isNew(value: boolean) { this.showNew.set(value); }
  @Output() readonly move = new EventEmitter<IncidentMove>();

  readonly steps = INCIDENT_STEPS;
  readonly selected = signal<IncidentState | null>(null);
  readonly titleId = computed(() => incidentTitleId(this.cardState()?.id ?? ''));
  readonly selectId = computed(() => `obs-incident-move-${this.cardState()?.id ?? ''}`);

  constructor() {
    // A new status offers new moves: start again at the first one.
    let lastState: IncidentState | null = null;
    effect(() => {
      const card = this.cardState();
      if (!card) return;
      const { moves, incident } = card;
      untracked(() => {
        const current = this.selected();
        if (incident.state !== lastState || !current || !moves.some((move) => move.state === current)) this.selected.set(moves[0]?.state ?? null);
        lastState = incident.state;
      });
    });
  }

  stateLabel(state: IncidentState): string {
    return incidentStateLabel(state);
  }

  pick(event: Event): void {
    const value = (event.target as HTMLSelectElement | null)?.value;
    const move = this.cardState()?.moves.find((item) => item.state === value);
    if (move) this.selected.set(move.state);
  }

  submit(): void {
    const move = this.cardState()?.moves.find((item) => item.state === this.selected());
    if (move && !this.isBusy()) this.move.emit(move);
  }
}

export const incidentTitleId = (incidentId: string): string => `obs-incident-title-${incidentId}`;
