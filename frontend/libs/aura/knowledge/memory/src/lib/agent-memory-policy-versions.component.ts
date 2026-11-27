import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, booleanAttribute, inject, signal } from '@angular/core';
import type { AgentMemoryPolicy } from '@aura/aura-api-client';
import { AuraPreferencesService, ButtonComponent, IconComponent, LoadMoreComponent, PillComponent, SkeletonComponent } from '@aura/shared/ui';
import { shortDate, versionSummary } from './agent-memory-policy-levels';

export const MEMORY_VERSIONS_PAGE_SIZE = 50;

/** What it remembers › Earlier versions: Current pill, "Use this version", inline failure, 50 at a time (ASST-19, MEM-29). */
@Component({
  selector: 'aura-agent-memory-policy-versions',
  standalone: true,
  imports: [ButtonComponent, IconComponent, LoadMoreComponent, PillComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="sr-only" role="status">{{ loading ? 'Loading versions…' : '' }}</span>
    <section class="versions" aria-labelledby="amp-versions-title" [attr.aria-busy]="loading ? 'true' : null">
      <h3 id="amp-versions-title">Earlier versions</h3>
      @if (loading) {
        <aura-skeleton variant="text" [count]="2" />
      } @else {
        @for (policy of shownVersions(); track policy.id) {
          <article class="vrow">
            <div class="top"><b>Version {{ policy.revision }}</b>@if (policy.id === currentId) { <aura-pill tone="accent">Current</aura-pill> }</div>
            <p class="meta">@if (dateOf(policy); as date) { <time [attr.datetime]="policy.createdAt">{{ date }}</time> · }{{ summaryOf(policy) }}</p>
            @if (prefs.showTechnicalDetails()) { <p class="tech"><span>Policy</span> <code>{{ policy.id }}</code></p> }
            @if (policy.id !== currentId && !readOnly) {
              <div class="act">
                <button auraButton type="button" size="sm" [busy]="busyId === policy.id" [disabled]="busyId !== null && busyId !== policy.id" [attr.aria-describedby]="failedId === policy.id ? 'amp-version-error-' + policy.id : null" (click)="use.emit(policy)">Use this version</button>
                @if (failedId === policy.id) { <p class="error" role="alert" [id]="'amp-version-error-' + policy.id"><aura-icon name="circle-alert" [size]="16" />Couldn't switch to version {{ policy.revision }}. Refresh and try again.</p> }
              </div>
            }
          </article>
        } @empty { <p class="meta">No earlier versions.</p> }
        @if (versions.length > pageSize) {
          <aura-load-more [shown]="shownVersions().length" [total]="versions.length" itemLabel="versions" [hasMore]="shownVersions().length < versions.length" (loadMore)="showMore()" />
        }
        @if (versions.length > 0) { <p class="note">Chats already going keep the version they started with.</p> }
      }
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .versions { display: flex; flex-direction: column; gap: 8px; }
    h3 { font: var(--text-section); margin: 0 0 4px; }
    .vrow { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 6px; padding: 12px 0; }
    .vrow:first-of-type { border-top: 0; padding-top: 0; }
    .top { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .top b { font: var(--text-label); }
    .meta, .note, .tech { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .note { font-size: .75rem; }
    .tech code { font-family: var(--font-mono); font-size: .75rem; }
    .act { align-items: flex-start; display: flex; flex-direction: column; gap: 6px; }
    .error { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); gap: 6px; margin: 0; }
    .error aura-icon { margin-top: 1px; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
  `],
})
export class AgentMemoryPolicyVersionsComponent implements OnChanges {
  readonly prefs = inject(AuraPreferencesService);
  /** Newest first. */
  @Input() versions: ReadonlyArray<AgentMemoryPolicy> = [];
  @Input() currentId: string | null = null;
  @Input({ transform: booleanAttribute }) loading = false;
  @Input({ transform: booleanAttribute }) readOnly = false;
  @Input() busyId: string | null = null;
  @Input() failedId: string | null = null;
  @Input() nameOf: (id: string) => string = () => 'another assistant';
  @Input() pageSize = MEMORY_VERSIONS_PAGE_SIZE;
  @Output() readonly use = new EventEmitter<AgentMemoryPolicy>();
  private readonly limit = signal(MEMORY_VERSIONS_PAGE_SIZE);
  private readonly list = signal<ReadonlyArray<AgentMemoryPolicy>>([]);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['pageSize']) this.limit.set(this.pageSize);
    if (changes['versions']) this.list.set(this.versions);
  }

  shownVersions(): ReadonlyArray<AgentMemoryPolicy> { return this.list().slice(0, this.limit()); }
  showMore(): void { this.limit.update((value) => value + this.pageSize); }
  summaryOf(policy: AgentMemoryPolicy): string { return versionSummary(policy, this.nameOf); }
  dateOf(policy: AgentMemoryPolicy): string { return shortDate(policy.createdAt); }
}
