import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import type { ActiveResearchDetail } from '@aura/aura-api-client';
import { ButtonComponent, IconComponent, PillComponent, StatusMessageComponent } from '@aura/shared/ui';
import { RESEARCH_DRAWER_STYLES, ResearchAdvancedComponent, ResearchSourcesComponent, researchSourceItems, type ResearchAdvancedRow } from './research-sources.component';
import { ResearchStore } from './research-store';
import { depthLabel, formatAgo, formatMinutesUsed, researchProgress, researchStatus, researchSteps } from './research-view';

/**
 * RES-09 running research in the drawer: progress with vertical steps, sources so far (newest
 * first, "just added"), stream recovery banners, Stop research and Advanced usage. No time
 * estimates: the API has none.
 */
@Component({
  selector: 'aura-research-running',
  standalone: true,
  imports: [ButtonComponent, IconComponent, PillComponent, StatusMessageComponent, ResearchSourcesComponent, ResearchAdvancedComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let d = value();
    @if (d) {
      <div class="stack">
        @if (store.errorFor('stale')) {
          <aura-status-message tone="warning" title="This progress may be out of date">
            <span class="banner-text">Aura lost track of live updates.</span>
            <button auraButton type="button" size="sm" icon="refresh" class="banner-action" (click)="store.refreshSelected()">Refresh</button>
          </aura-status-message>
        } @else if (reconnecting()) {
          <aura-status-message tone="info" title="Reconnecting to live updates…">The research keeps running. Progress will catch up in a moment.</aura-status-message>
        }
        <div class="head">
          <aura-pill [tone]="status().tone">{{ status().label }}</aura-pill>
          <h3 class="question" tabindex="-1">{{ d.question }}</h3>
          <p class="meta">{{ meta() }}</p>
        </div>
        <section class="progress" aria-label="Progress">
          <p class="headline" role="status" [attr.aria-label]="progress().label"><b>{{ progress().headline }}</b></p>
          <div class="bar" aria-hidden="true"><i [style.width.%]="progress().percent"></i></div>
          <ol class="vsteps" aria-label="Steps">
            @for (step of steps(); track step.id) {
              <li [class]="step.state" [attr.aria-current]="step.state === 'now' ? 'step' : null">
                <span class="dot" aria-hidden="true">
                  @if (step.state === 'done') { <aura-icon name="check" [size]="12" /> } @else { {{ step.number }} }
                </span>
                <div>
                  <b>{{ step.long }}</b>@if (step.state === 'done') { <span class="sr-only"> (done)</span> }
                  @if (step.detail) { <span class="sub">{{ step.detail }}</span> }
                </div>
              </li>
            }
          </ol>
        </section>
        <aura-research-sources [heading]="'Sources so far (' + d.sourceCount + ')'" [items]="sources()" emptyText="No sources yet. They appear here as Aura reads them." />
        <p class="note">It keeps going if you leave this page. You'll find the report here and in Made by Aura when it's done.</p>
        @if (d.capabilities.canCancel) {
          <button auraButton type="button" variant="secondary" class="stop" (click)="stop.emit()">Stop research</button>
        }
        <aura-research-advanced [rows]="advanced()" [researchId]="d.id" [taskId]="d.taskRef.taskId" [version]="d.version" />
      </div>
    }
  `,
  styles: [RESEARCH_DRAWER_STYLES, `
    .progress { background: var(--surface-subtle); border-radius: var(--r-md); display: flex; flex-direction: column; gap: 10px; padding: var(--space-4); }
    .headline { font: var(--text-meta); margin: 0; }
    .headline b { font-weight: 650; }
    .bar { background: var(--surface-sunken); border-radius: 999px; height: 8px; overflow: hidden; }
    .bar i { background: var(--accent); border-radius: inherit; display: block; height: 100%; }
    .vsteps { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .vsteps li { align-items: start; display: grid; font: var(--text-body); font-size: .875rem; gap: 10px; grid-template-columns: 24px minmax(0, 1fr); padding: 6px 0; }
    .vsteps b { font-weight: 600; }
    .vsteps .sub { color: var(--text-muted); display: block; font: var(--text-meta); }
    .dot { align-items: center; background: var(--surface); border: 2px solid var(--border); border-radius: 999px; box-sizing: border-box; color: var(--text-muted); display: flex; font-size: .6875rem; font-weight: 700; height: 22px; justify-content: center; width: 22px; }
    .vsteps li.done .dot { background: var(--success-surface); border-color: var(--success); color: var(--success-text); }
    .vsteps li.now .dot { background: var(--info-surface); border-color: var(--info); color: var(--info-text); }
    .vsteps li.now b { color: var(--info-text); font-weight: 700; }
    .vsteps li.todo { color: var(--text-muted); }
    .stop { align-self: flex-start; }
    .banner-text { display: block; }
    .banner-action { margin-top: var(--space-2); }
    @media (prefers-reduced-motion: no-preference) { .bar i { transition: width .3s ease-out; } }
    @media (forced-colors: active) { .bar i { background: Highlight; } }
  `],
})
export class ResearchRunningComponent implements OnChanges {
  readonly store = inject(ResearchStore);

  @Input({ required: true }) detail!: ActiveResearchDetail;
  /** "Stop research" was pressed; the drawer opens the stop dialog. */
  @Output() readonly stop = new EventEmitter<void>();

  readonly value = signal<ActiveResearchDetail | null>(null);
  /** The bound input; set before first render (aura-research-running requires it). */
  private current(): ActiveResearchDetail {
    const value = this.value();
    if (!value) throw new Error('aura-research-running: the required input is missing.');
    return value;
  }
  ngOnChanges(changes: SimpleChanges): void { if (changes['detail']) this.value.set(this.detail); }

  readonly status = computed(() => researchStatus(this.current()));
  readonly meta = computed(() => { const d = this.current(); const ago = formatAgo(d.createdAt); return ago ? `${depthLabel(d.mode)} · started ${ago}` : depthLabel(d.mode); });
  readonly progress = computed(() => researchProgress(this.current().stage, this.value()));
  readonly steps = computed(() => researchSteps(this.current().stage, this.value()));
  readonly reconnecting = computed(() => { const state = this.store.streamState(); return state === 'disconnected' || state === 'malformed' || state === 'gap'; });
  /** Numbered in the order Aura read them, shown newest first. */
  readonly sources = computed(() => researchSourceItems(this.store.evidencePage()?.items ?? [], this.store.newSourceIds()).reverse());
  readonly advanced = computed<ResearchAdvancedRow[]>(() => {
    const d = this.current();
    return [
      { label: 'Sources read', value: `${d.consumedBudget.fetchedSources} of ${d.admittedBudget.fetchedSources}`, numeric: true },
      { label: 'Web searches', value: `${d.consumedBudget.searchRequests} of ${d.admittedBudget.searchRequests}`, numeric: true },
      { label: 'Time used', value: formatMinutesUsed(d.consumedBudget.wallTimeSeconds, d.admittedBudget.wallTimeSeconds), numeric: true },
    ];
  });
}
