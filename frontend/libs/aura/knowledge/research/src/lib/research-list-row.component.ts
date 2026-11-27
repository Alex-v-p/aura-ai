import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, IconComponent, PillComponent, TruncateComponent, type AuraIconName, type AuraPillTone } from '@aura/shared/ui';
import type { ActiveResearchDetail, ResearchSummary } from '@aura/aura-api-client';
import { ResearchActions } from './research-actions';
import {
  deletionView, depthLabel, formatAgo, formatDay, plural, researchProgress, researchReason, researchStatus, researchSteps, type ResearchStatusKind,
} from './research-view';

const STATUS_ICONS: Record<ResearchStatusKind, AuraIconName> = {
  running: 'search',
  finished: 'file-text',
  partly_done: 'clock',
  stopped: 'stop',
  not_finished: 'circle-alert',
  deleting: 'trash',
  cleanup_failed: 'trash',
  cleanup_unknown: 'trash',
  deleted: 'trash',
};
const TOMBSTONES: ReadonlySet<ResearchStatusKind> = new Set(['deleting', 'cleanup_failed', 'cleanup_unknown', 'deleted']);

/** Row title: the question when known; otherwise an honest fallback (the list API has no question). */
export function researchRowTitle(item: ResearchSummary, detail: ActiveResearchDetail | null | undefined): string {
  if (item.contentState !== 'active') return 'Deleted research';
  const question = detail?.question?.trim();
  return question ? question : `${depthLabel(item.mode)} research`;
}

/** Row meta line, as on the boards. */
export function researchRowMeta(item: ResearchSummary, detail: ActiveResearchDetail | null | undefined, now: Date = new Date()): string {
  const status = researchStatus(item);
  if (TOMBSTONES.has(status.kind) && item.contentState !== 'active') {
    const line = deletionView({ id: item.id, version: item.version, contentState: item.contentState }).rowLine;
    if (status.kind !== 'deleted') return line;
    const day = formatDay(item.updatedAt, now).replace(/^\p{L}+ (?=\d)/u, '');
    return day ? `${line} ${day}` : line;
  }
  const depth = depthLabel(item.mode);
  if (status.kind === 'running') {
    const ago = formatAgo(item.createdAt, now);
    return ago ? `${depth} · started ${ago}` : depth;
  }
  const parts = [depth];
  const day = formatDay(item.finishedAt ?? item.updatedAt, now);
  if (status.kind === 'finished') {
    if (day) parts.push(day.startsWith('today') ? `finished ${day}` : day);
    if (detail) parts.push(plural(detail.sourceCount, 'source'));
    return parts.join(' · ');
  }
  if (day) parts.push(day);
  const reason = detail ? researchReason(detail) : null;
  if (reason) parts.push(reason.rowLine);
  return parts.join(' · ');
}

/** One row of "Your research" (RES-05) with running progress (RES-06) and row actions. */
@Component({
  selector: 'aura-research-list-row',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, PillComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'listitem', '[class.sel]': 'selected', '[class.dim]': 'tombstone()', '[class.has-body]': 'hasBody()' },
  template: `
    <div [class]="'ico tone-' + tileTone()" aria-hidden="true"><aura-icon [name]="icon()" [size]="18" /></div>
    <div class="grow">
      <div class="head">
        <div class="text">
          <a class="t" [routerLink]="['/research', item.id]" [attr.aria-current]="selected ? 'true' : null"><aura-truncate [text]="title()" /></a>
          <p class="s">{{ meta() }}</p>
        </div>
        <aura-pill [tone]="status().tone" [dot]="status().kind !== 'deleted'">{{ status().label }}</aura-pill>
      </div>
      @if (progress(); as p) {
        <div class="progress" role="status" [attr.aria-label]="p.label">
          <b class="headline">{{ p.headline }}</b>
          <div class="bar" aria-hidden="true"><i [style.width.%]="p.percent"></i></div>
          <ol class="steps">
            @for (step of steps(); track step.id; let last = $last) {
              <li [class]="step.state">@if (step.state === 'done') { <aura-icon name="check" [size]="14" [strokeWidth]="2.4" /> }{{ step.short }}</li>
              @if (!last) { <li class="sep" aria-hidden="true">›</li> }
            }
          </ol>
        </div>
      }
      @if (showActions()) {
        <div class="actions">
          @if (canStop()) {
            <button auraButton type="button" variant="secondary" size="sm" icon="stop" (click)="stop.emit(item)">Stop</button>
          }
          @if (reason()?.keepGoing) {
            <button auraButton type="button" variant="secondary" size="sm" (click)="actions.keepGoing(item.id)">Keep going (once)</button>
          }
          @if (status().kind === 'partly_done') {
            <a class="link" [routerLink]="['/research', item.id]">Open partial report</a>
          }
          @if (canTryAgain()) {
            <button auraButton type="button" variant="secondary" size="sm" icon="refresh" [busy]="retrying()" [disabled]="retrying()" (click)="tryAgain()">Try again</button>
          }
          @if (canDelete()) {
            <button auraButton type="button" variant="ghost" size="sm" (click)="actions.delete(item.id)">Delete</button>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    :host { align-items: flex-start; border-top: 1px solid var(--border); box-sizing: border-box; display: flex; gap: 14px; min-height: 60px; padding: 14px 16px; position: relative; }
    :host(:hover) { background: var(--surface-subtle); }
    :host(.sel), :host(.sel:hover) { background: var(--accent-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    :host(.dim) .t, :host(.dim) .s { color: var(--text-muted); }
    .ico { align-items: center; background: var(--surface-sunken); border-radius: 10px; color: var(--text-muted); display: flex; flex: 0 0 36px; height: 36px; justify-content: center; width: 36px; }
    .ico.tone-info { background: var(--info-surface); color: var(--info-text); }
    .ico.tone-success { background: var(--success-surface); color: var(--success-text); }
    .ico.tone-warning { background: var(--warning-surface); color: var(--warning-text); }
    .ico.tone-danger { background: var(--danger-surface); color: var(--danger-text); }
    .grow { display: flex; flex: 1 1 auto; flex-direction: column; gap: 8px; min-width: 0; }
    .head { align-items: flex-start; display: flex; gap: 12px; justify-content: space-between; min-width: 0; }
    .text { flex: 1 1 auto; min-width: 0; }
    .t { border-radius: var(--r-sm); color: var(--text); display: block; font: var(--text-label); min-height: 24px; line-height: 24px; text-decoration: none; }
    /* The whole row opens the report; buttons and links inside stay above this layer. */
    .t::after { content: ''; inset: 0; position: absolute; }
    .t:hover { text-decoration: underline; }
    .t:focus-visible { outline: none; }
    .t:focus-visible::after { border-radius: var(--r-sm); outline: 2px solid var(--focus); outline-offset: -2px; }
    .s { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    aura-pill { flex: 0 0 auto; margin-top: 2px; }
    .progress { display: flex; flex-direction: column; gap: 6px; }
    .headline { font: var(--text-meta); font-weight: 600; }
    .bar { background: var(--surface-sunken); border-radius: 999px; height: 8px; overflow: hidden; }
    .bar i { background: var(--info); border-radius: 999px; display: block; height: 100%; transition: width .25s ease-out; }
    .steps { display: flex; flex-wrap: wrap; font-size: .75rem; gap: 6px; list-style: none; margin: 0; padding: 0; }
    .steps li { align-items: center; color: var(--text-muted); display: inline-flex; gap: 4px; }
    .steps li.done { color: var(--success-text); }
    .steps li.now { color: var(--info-text); font-weight: 700; }
    .steps .sep { color: var(--text-muted); }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; position: relative; z-index: 1; }
    .link { align-items: center; border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; font: var(--text-meta); min-height: 24px; padding: 0 4px; }
    .link:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    @media (pointer: coarse) { .link { min-height: 44px; } }
    @media (prefers-reduced-motion: reduce) { .bar i { transition: none; } }
    @media (forced-colors: active) { .bar { border: 1px solid CanvasText; } .bar i { background: Highlight; } }
    @media (max-width: 760px) {
      :host { padding: 14px; }
      .ico { display: none; }
      .head { flex-wrap: wrap; gap: 6px; }
    }
  `],
})
export class ResearchListRowComponent {
  readonly actions = inject(ResearchActions);

  private readonly itemSignal = signal<ResearchSummary | null>(null);
  /** The bound input; set before first render (aura-research-list-row requires it). */
  private current(): ResearchSummary {
    const value = this.itemSignal();
    if (!value) throw new Error('aura-research-list-row: the required input is missing.');
    return value;
  }
  private readonly detailSignal = signal<ActiveResearchDetail | null>(null);
  private readonly nowSignal = signal(new Date());

  @Input({ required: true }) set item(value: ResearchSummary) { this.itemSignal.set(value); }
  get item(): ResearchSummary { return this.current(); }
  @Input() set detail(value: ActiveResearchDetail | null | undefined) { this.detailSignal.set(value ?? null); }
  @Input() set now(value: Date) { this.nowSignal.set(value); }
  @Input() selected = false;
  @Output() readonly stop = new EventEmitter<ResearchSummary>();

  readonly retrying = signal(false);

  readonly status = computed(() => researchStatus(this.current()));
  readonly tombstone = computed(() => TOMBSTONES.has(this.status().kind));
  readonly icon = computed(() => STATUS_ICONS[this.status().kind]);
  readonly tileTone = computed<AuraPillTone>(() => this.status().kind === 'deleting' ? 'neutral' : this.status().tone);
  readonly title = computed(() => researchRowTitle(this.current(), this.detailSignal()));
  readonly meta = computed(() => researchRowMeta(this.current(), this.detailSignal(), this.nowSignal()));
  readonly reason = computed(() => { const detail = this.detailSignal(); return detail && !this.tombstone() ? researchReason(detail) : null; });
  readonly progress = computed(() => this.status().kind === 'running' ? researchProgress(this.current().stage, this.detailSignal()) : null);
  readonly steps = computed(() => researchSteps(this.current().stage, this.detailSignal()));
  readonly canStop = computed(() => this.status().kind === 'running' && this.current().capabilities.canCancel);
  readonly canTryAgain = computed(() => this.status().kind === 'not_finished' && !!this.reason()?.tryAgain);
  readonly canDelete = computed(() => this.status().kind === 'not_finished' && this.current().capabilities.canDelete);
  readonly showActions = computed(() => this.canStop() || !!this.reason()?.keepGoing || this.status().kind === 'partly_done' || this.canTryAgain() || this.canDelete());
  readonly hasBody = computed(() => !!this.progress() || this.showActions());

  async tryAgain(): Promise<void> {
    if (this.retrying()) return;
    this.retrying.set(true);
    try { await this.actions.tryAgain(this.item); } finally { this.retrying.set(false); }
  }
}
