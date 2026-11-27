import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, inject } from '@angular/core';
import type { MemoryReindexStatus } from '@aura/aura-api-client';
import { AuraPreferencesService, ButtonComponent, CardComponent, PillComponent, StatusMessageComponent } from '@aura/shared/ui';
import { memorySearchView, progressPercent, type MemorySearchView } from './memory-settings-support';

/**
 * Memory search card (MEM-26): up to date / updating with progress / stopped with Resume / done.
 * Progress shows numbers only when Core reports a total. The reindex has no task id, so there is
 * no "See in Tasks" link.
 */
@Component({
  selector: 'aura-memory-settings-search',
  standalone: true,
  imports: [ButtonComponent, CardComponent, DatePipe, PillComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card class="card">
      <section class="search" aria-labelledby="memory-search-heading">
        <div class="head">
          <h2 id="memory-search-heading">Memory search</h2>
          @if (view; as v) { <aura-pill [tone]="v.tone">{{ v.pill }}</aura-pill> }
        </div>
        <!-- Announce phase changes only, not every progress tick. -->
        <span class="sr-only" role="status">{{ view ? 'Memory search: ' + view.pill : '' }}</span>
        @if (status && view; as v) {
          <div class="state">
            @switch (v.state) {
              @case ('updating') {
                <p>Updating memory search@if (v.progress; as p) {: <b class="num">{{ p.done }} of {{ p.total }}</b> done} @else {…}</p>
              }
              @case ('stopped') {
                <p>Stopped@if (v.progress; as p) { at <b class="num">{{ p.done }} of {{ p.total }}</b>}. {{ v.oldSearchWorks ? 'Search still works the old way.' : "Search isn't ready yet." }}</p>
              }
              @case ('done') {
                <p>All memories now use {{ embeddingName || 'the new search model' }}.@if (status.completedAt) { <span class="meta"> Finished {{ status.completedAt | date: 'd MMM, HH:mm' }}.</span>}</p>
              }
              @default {
                <p>Search is up to date.@if (status.completedAt) { <span class="meta"> Last rebuilt {{ status.completedAt | date: 'd MMM' }}.</span>}</p>
              }
            }
          </div>
          @if (v.state !== 'idle' && v.progress; as p) {
            <div class="bar" role="progressbar" aria-label="Memory search update progress" aria-valuemin="0" [attr.aria-valuemax]="p.total" [attr.aria-valuenow]="p.done">
              <span [style.width.%]="percent(v)"></span>
            </div>
          }
          @if (v.state === 'updating') {
            <p class="meta">@if (status.startedAt) {Started {{ status.startedAt | date: 'HH:mm' }}. }{{ v.oldSearchWorks ? "Search keeps working the old way until it's done." : 'Search starts working when this is done.' }}</p>
          }
          @if (v.state === 'stopped') {
            @if (error) { <aura-status-message tone="danger" title="Couldn't resume" live="assertive">{{ error }}</aura-status-message> }
            @if (v.canResume) {
              <div><button auraButton type="button" icon="play" [busy]="saving" [disabled]="saving" (click)="resumeRebuild.emit()">Resume</button></div>
            } @else {
              <p class="meta">Aura can't resume this one. Save the models again under Advanced to start over.</p>
            }
          }
          @if (technical() && (status.replacementGeneration || status.activeGeneration)) {
            <p class="meta tech">
              @if (status.activeGeneration; as active) {In use: generation {{ active.generation }} ({{ active.model.modelId }}). }
              @if (status.replacementGeneration; as next) {Building: generation {{ next.generation }} ({{ next.model.modelId }}). }
              Phase: {{ status.phase }}.
            </p>
          }
        } @else {
          <p class="meta">Memory search status isn't available right now.</p>
        }
      </section>
    </aura-card>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .card { height: 100%; }
    .search { display: flex; flex-direction: column; gap: var(--space-3); }
    .head { align-items: center; display: flex; gap: var(--space-2); justify-content: space-between; }
    h2 { font: var(--text-card-title); margin: 0; }
    p { margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .tech { font-family: var(--font-mono); }
    .num { font-variant-numeric: tabular-nums; }
    .bar { background: var(--surface-sunken); border-radius: 999px; height: 6px; overflow: hidden; }
    .bar span { background: var(--accent); border-radius: inherit; display: block; height: 100%; }
    @media (prefers-reduced-motion: no-preference) { .bar span { transition: width .25s ease-out; } }
    @media (forced-colors: active) { .bar { border: 1px solid CanvasText; } .bar span { background: Highlight; } }
  `],
})
export class MemorySettingsSearchComponent {
  private readonly preferences = inject(AuraPreferencesService);
  readonly technical = this.preferences.showTechnicalDetails;

  view: MemorySearchView | null = null;
  private statusValue: MemoryReindexStatus | null = null;
  @Input() set status(value: MemoryReindexStatus | null) { this.statusValue = value; this.view = value ? memorySearchView(value) : null; }
  get status(): MemoryReindexStatus | null { return this.statusValue; }
  @Input() embeddingName = '';
  @Input({ transform: booleanAttribute }) saving = false;
  @Input() error: string | null = null;
  @Output() readonly resumeRebuild = new EventEmitter<void>();

  percent(view: MemorySearchView): number { return progressPercent(view.progress); }
}
