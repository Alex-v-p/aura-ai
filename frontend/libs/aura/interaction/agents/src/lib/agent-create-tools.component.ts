import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, computed, inject } from '@angular/core';
import { AuraPreferencesService, ButtonComponent, IconComponent, SkeletonComponent, SwitchComponent } from '@aura/shared/ui';
import type { ToolDescriptorSummary, ToolGrant } from './tool-policy-models';
import { DOCUMENT_SEARCH_TOOL_ID, MEMORY_SEARCH_TOOL_ID } from './tool-policy-models';
import { ToolPolicyStore } from './tool-policy-store';

/** Plain names for the tools Aura ships today; anything else uses its registry name. */
const FRIENDLY_TOOLS: Readonly<Record<string, { label: string; description: string }>> = {
  [MEMORY_SEARCH_TOOL_ID]: { label: 'Search your memory', description: 'Looks up things Aura saved about you.' },
  [DOCUMENT_SEARCH_TOOL_ID]: { label: 'Search your files', description: 'Reads ready files in Library.' },
};

export interface AgentCreateToolRow {
  readonly key: string;
  readonly toolId: string;
  readonly toolVersion: number;
  readonly label: string;
  readonly description: string;
  readonly technical: string;
  readonly asksFirst: boolean;
}

export function toToolRow(tool: ToolDescriptorSummary): AgentCreateToolRow {
  const friendly = FRIENDLY_TOOLS[tool.id];
  return {
    key: `${tool.id}:${tool.version}`,
    toolId: tool.id,
    toolVersion: tool.version,
    label: friendly?.label ?? tool.displayName,
    description: friendly?.description ?? tool.description,
    technical: `${tool.id} v${tool.version} · ${tool.permissionScope} · confirmation: ${tool.confirmation}`,
    asksFirst: tool.confirmation !== 'never',
  };
}

/** "Each one stops after 30 seconds." from the catalog's timeouts (call limits are set by Aura after creation). */
export function toolLimitsSentence(catalog: ReadonlyArray<ToolDescriptorSummary>): string {
  if (!catalog.length) return '';
  const seconds = Math.round(Math.max(...catalog.map((tool) => tool.timeoutMs)) / 1000);
  return seconds > 0 ? `Each one stops after ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.` : '';
}

/** New assistant › Advanced › What it can use: initial tool grants, off unless turned on. */
@Component({
  selector: 'aura-agent-create-tools',
  standalone: true,
  imports: [ButtonComponent, IconComponent, SkeletonComponent, SwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="block" aria-labelledby="agent-create-tools-title">
      <h3 id="agent-create-tools-title">What it can use</h3>
      <p class="lead">Off unless you turn it on.@if (readOnlyTools()) { It can only read, never change or send. }</p>
      @if (store.catalogLoading()) {
        <p class="meta" role="status">Loading what it can use…</p>
        <div aria-busy="true"><aura-skeleton variant="row" [count]="2" /></div>
      } @else if (store.catalogError()) {
        <div class="note note-danger" role="alert">
          <aura-icon name="circle-alert" [size]="20" />
          <div class="grow"><b>We couldn't load what it can use</b><p>You can still create it with nothing turned on, and change this later.</p></div>
          <button auraButton type="button" size="sm" icon="refresh" (click)="retry()">Try again</button>
        </div>
      } @else if (rows().length === 0) {
        <div class="note">
          <aura-icon name="info" [size]="20" />
          <div class="grow"><b>Nothing available to turn on yet</b><p>When Aura adds abilities like searching your files, they show up here.</p></div>
        </div>
      } @else {
        <ul class="rows">
          @for (row of rows(); track row.key) {
            <li class="row">
              <div class="txt">
                <span class="name" [id]="'agent-create-tool-' + $index">{{ row.label }}</span>
                <p class="aura-clamp-2" [title]="row.description">{{ row.description }}@if (row.asksFirst) { Asks you first. }</p>
                @if (prefs.showTechnicalDetails()) { <p class="tech">{{ row.technical }}</p> }
              </div>
              <aura-switch [labelledBy]="'agent-create-tool-' + $index" [checked]="isOn(row)" [disabled]="disabled" (checkedChange)="toggle(row, $event)" />
            </li>
          }
        </ul>
        @if (limits()) { <p class="meta">{{ limits() }}</p> }
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .block { display: flex; flex-direction: column; gap: 4px; }
    h3 { font: var(--text-card-title); margin: 0; }
    .lead, .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .meta { margin-top: 4px; }
    .rows { list-style: none; margin: 4px 0 0; padding: 0; }
    .row { align-items: flex-start; border-top: 1px solid var(--border); display: flex; gap: 12px; padding: 12px 0; }
    .row:first-child { border-top: 0; }
    .txt { flex: 1 1 auto; min-width: 0; }
    .name { display: block; font: var(--text-label); }
    .txt p { color: var(--text-muted); font: var(--text-meta); margin: 2px 0 0; }
    .txt .tech { font-family: var(--font-mono); overflow-wrap: anywhere; }
    .note { align-items: flex-start; background: var(--surface-subtle); border-radius: var(--r-md); display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; padding: 12px 16px; }
    .note aura-icon { color: var(--text-muted); margin-top: 1px; }
    .note-danger { background: var(--danger-surface); }
    .note-danger aura-icon { color: var(--danger-text); }
    .note .grow { flex: 1 1 14rem; min-width: 0; }
    .note b { font: var(--text-label); }
    .note p { color: var(--text-muted); font: var(--text-meta); margin: 2px 0 0; }
  `],
})
export class AgentCreateToolsComponent {
  readonly store = inject(ToolPolicyStore);
  readonly prefs = inject(AuraPreferencesService);
  @Input() grants: ReadonlyArray<ToolGrant> | undefined;
  @Input({ transform: booleanAttribute }) disabled = false;
  @Output() readonly grantsChange = new EventEmitter<ReadonlyArray<ToolGrant> | undefined>();

  readonly rows = computed(() => this.store.catalog().map(toToolRow));
  readonly limits = computed(() => toolLimitsSentence(this.store.catalog()));
  readonly readOnlyTools = computed(() => this.store.catalog().length > 0 && this.store.catalog().every((tool) => tool.classification === 'read'));

  constructor() { void this.store.loadCatalog(); }

  isOn(row: AgentCreateToolRow): boolean { return Boolean(this.grants?.some((grant) => grant.toolId === row.toolId && grant.toolVersion === row.toolVersion)); }

  toggle(row: AgentCreateToolRow, on: boolean): void {
    const others = (this.grants ?? []).filter((grant) => !(grant.toolId === row.toolId && grant.toolVersion === row.toolVersion));
    const next = on ? [...others, { toolId: row.toolId, toolVersion: row.toolVersion }] : others;
    this.grantsChange.emit(next.length ? next : undefined);
  }

  retry(): void { void this.store.loadCatalog(); }
}
