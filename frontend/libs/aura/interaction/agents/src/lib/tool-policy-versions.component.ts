import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, computed, inject, signal } from '@angular/core';
import type { AgentToolPolicy, ToolDescriptorSummary } from '@aura/aura-api-client';
import { AuraPreferencesService, CardComponent, ErrorStateComponent, IconComponent, LoadMoreComponent, PillComponent, SkeletonComponent } from '@aura/shared/ui';
import { grantKeys, limitsShort, plainTool, policySummary, versionDate } from './tool-policy-plain';

export const TOOL_POLICY_VERSIONS_PAGE_SIZE = 50;

interface VersionRow {
  readonly policy: AgentToolPolicy;
  readonly current: boolean;
  readonly date: string;
  readonly summary: string;
  readonly details: ReadonlyArray<{ readonly label: string; readonly value: string }>;
}

/** "Earlier versions" side card on /agents/:id/tools (ASST-15): newest first, 50 at a time, rows expand to what was on. */
@Component({
  selector: 'aura-tool-policy-versions',
  standalone: true,
  imports: [CardComponent, ErrorStateComponent, IconComponent, LoadMoreComponent, PillComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      <section class="versions" aria-labelledby="tool-versions-heading">
        <h3 id="tool-versions-heading">Earlier versions</h3>
        @if (loading && !error) { <p class="sr-only" role="status">Loading versions…</p> }
        @if (error) {
          <aura-error-state compact [headingLevel]="3" title="Couldn't load earlier versions." message="" (retry)="retry.emit()" />
        } @else if (loading) {
          <div aria-busy="true"><aura-skeleton variant="row" [count]="3" /></div>
        } @else if (!rows().length) {
          <p class="muted">No earlier versions. Each save adds one here.</p>
        } @else {
          <ul class="list">
            @for (row of rows().slice(0, shown()); track row.policy.id) {
              <li class="vrow">
                @if (row.current) {
                  <div class="top"><span class="title">Version {{ row.policy.revision }}</span><aura-pill tone="accent" [dot]="false">Current</aura-pill></div>
                  <p class="meta">{{ row.date }} · {{ row.summary }}</p>
                  @if (prefs.showTechnicalDetails()) { <p class="meta mono">{{ row.policy.id }}</p> }
                } @else {
                  <details>
                    <summary>
                      <aura-icon class="chev" name="chevron-right" [size]="16" />
                      <span class="title">Version {{ row.policy.revision }}</span>
                      <span class="meta">{{ row.date }} · {{ row.summary }}</span>
                    </summary>
                    <dl class="kv">
                      @for (item of row.details; track item.label) { <dt>{{ item.label }}</dt><dd>{{ item.value }}</dd> }
                      @if (prefs.showTechnicalDetails()) { <dt>Reference</dt><dd class="mono">{{ row.policy.id }}</dd> }
                    </dl>
                  </details>
                }
              </li>
            }
          </ul>
          <aura-load-more [shown]="visibleCount()" [total]="rows().length" itemLabel="versions" [hasMore]="visibleCount() < rows().length" (loadMore)="more()" />
        }
      </section>
    </aura-card>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .versions { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
    h3 { font: var(--text-card-title); margin: 0 0 var(--space-1); }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .list { list-style: none; margin: 0; padding: 0; }
    .vrow { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3) 0; }
    .vrow:first-child { border-top: 0; }
    .top { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .title { font: var(--text-label); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .mono { font-family: var(--font-mono); overflow-wrap: anywhere; }
    summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); list-style: none; min-height: 24px; }
    summary::-webkit-details-marker { display: none; }
    summary:hover .title { text-decoration: underline; }
    .chev { color: var(--text-muted); transition: transform .15s ease-out; }
    details[open] .chev { transform: rotate(90deg); }
    summary .meta { flex-basis: 100%; padding-left: var(--space-6); }
    .kv { display: grid; font: var(--text-meta); gap: var(--space-1) var(--space-3); grid-template-columns: minmax(0, auto) minmax(0, 1fr); margin: var(--space-2) 0 0 var(--space-6); }
    .kv dt { color: var(--text-muted); }
    .kv dd { margin: 0; overflow-wrap: anywhere; }
    @media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
  `],
})
export class ToolPolicyVersionsComponent {
  readonly prefs = inject(AuraPreferencesService);
  @Input() set policies(value: ReadonlyArray<AgentToolPolicy>) { this.policiesValue.set(value); }
  @Input() set catalog(value: ReadonlyArray<ToolDescriptorSummary>) { this.catalogValue.set(value); }
  @Input() set currentId(value: string | null) { this.currentValue.set(value); }
  /** Show the first 50 again when the page switches to another assistant. */
  @Input() set agentId(value: string) {
    if (value !== this.agentIdValue) this.shown.set(TOOL_POLICY_VERSIONS_PAGE_SIZE);
    this.agentIdValue = value;
  }
  @Input({ transform: booleanAttribute }) loading = false;
  @Input() error: string | null = null;
  @Output() readonly retry = new EventEmitter<void>();

  readonly shown = signal(TOOL_POLICY_VERSIONS_PAGE_SIZE);
  private readonly policiesValue = signal<ReadonlyArray<AgentToolPolicy>>([]);
  private readonly catalogValue = signal<ReadonlyArray<ToolDescriptorSummary>>([]);
  private readonly currentValue = signal<string | null>(null);
  private agentIdValue = '';
  readonly rows = computed<ReadonlyArray<VersionRow>>(() => this.build());

  visibleCount(): number { return Math.min(this.shown(), this.rows().length); }
  more(): void { this.shown.update((value) => value + TOOL_POLICY_VERSIONS_PAGE_SIZE); }

  private build(): ReadonlyArray<VersionRow> {
    const catalog = this.catalogValue();
    const now = new Date();
    const technical = this.prefs.showTechnicalDetails();
    const tools = catalog.map(plainTool);
    return [...this.policiesValue()].sort((a, b) => b.revision - a.revision).map((policy) => {
      const on = grantKeys(policy);
      const known = new Set(tools.map((tool) => tool.key));
      const extra = policy.grants.filter((grant) => !known.has(`${grant.toolId}:${grant.toolVersion}`)).map((grant) => ({ label: technical ? grant.toolId : 'Another ability', value: 'On' }));
      return {
        policy,
        current: policy.id === this.currentValue(),
        date: versionDate(policy.createdAt, now),
        summary: policySummary(policy, catalog),
        details: [
          ...tools.map((tool) => ({ label: tool.name, value: on.has(tool.key) ? 'On' : 'Off' })),
          ...extra,
          { label: 'Limits', value: limitsShort(policy) },
        ],
      };
    });
  }
}
