import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MemorySummary } from '@aura/aura-api-client';
import { IconButtonComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, PillComponent } from '@aura/shared/ui';
import { memoryStatusPill, memoryToastText, memoryUpdatedLabel, type MemoryRowAction } from './memory-saved-filters';

/**
 * One saved memory: text (2 lines), who can use it (assistant name links to its memory tab),
 * when it was updated, Pinned / status pills and the row "…" menu (MEM-10).
 * The source line ("From chat …") is not shown: the list summary has no provenance.
 */
@Component({
  selector: 'aura-memory-saved-row',
  standalone: true,
  imports: [IconButtonComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, PillComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="row" [class.off]="memory.status !== 'active'" [class.selected]="selected">
      <div class="copy">
        <a class="title" [id]="'memory-row-' + memory.id" [routerLink]="['/memory', memory.id]" [queryParams]="openQuery" [attr.aria-current]="selected ? 'true' : null">{{ memory.currentRevision.content }}</a>
        <p class="meta">
          @if (memory.scope.type === 'agent') {
            Only <a class="agent" [routerLink]="['/agents', memory.scope.agentProfileId, 'memory']">{{ agentName ?? 'one assistant' }}</a>
          } @else { All my assistants }
          <span aria-hidden="true"> · </span><span class="sr-only">, </span>Updated {{ updated }}
        </p>
      </div>
      @if (memory.pinned || statusPill) {
        <div class="tags">
          @if (memory.pinned) { <aura-pill tone="accent">Pinned</aura-pill> }
          @if (statusPill) { <aura-pill [tone]="memory.status === 'disputed' ? 'warning' : 'neutral'">{{ statusPill }}</aura-pill> }
        </div>
      }
      <button auraIconButton type="button" icon="ellipsis" size="sm" class="more" [attr.aria-label]="'More actions for ' + shortText" [attr.aria-busy]="busy ? 'true' : null" [auraMenuTriggerFor]="menu"></button>
      <ng-template #menu>
        <aura-menu [attr.aria-label]="'Actions for ' + shortText">
          <button auraMenuItem icon="pin" [disabled]="busy" (triggered)="act(memory.pinned ? 'unpin' : 'pin')">{{ memory.pinned ? 'Unpin' : 'Pin' }}</button>
          @if (memory.status === 'archived') {
            <button auraMenuItem icon="undo" (triggered)="act('reactivate')">Bring back</button>
          } @else {
            <button auraMenuItem icon="pencil" (triggered)="act('correct')">Correct…</button>
            @if (memory.status === 'disabled') {
              <button auraMenuItem icon="play" (triggered)="act('reactivate')">Turn back on</button>
            } @else {
              <button auraMenuItem icon="pause" (triggered)="act('disable')">Turn off</button>
            }
            <button auraMenuItem icon="archive" (triggered)="act('archive')">Archive</button>
          }
          <button auraMenuItem icon="workflow" (triggered)="act('link')">Link to another memory…</button>
          <aura-menu-separator />
          <button auraMenuItem icon="trash" tone="danger" (triggered)="act('delete')">Delete permanently…</button>
        </aura-menu>
      </ng-template>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .row { align-items: center; display: flex; gap: 14px; min-height: 60px; padding: 14px 16px; box-sizing: border-box; }
    .row:hover { background: var(--surface-subtle); }
    .row.selected { background: var(--accent-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    .row.off .title { color: var(--text-muted); }
    .copy { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-width: 0; }
    .title { -webkit-box-orient: vertical; color: var(--text); display: -webkit-box; font: var(--text-label); -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; text-decoration: none; }
    .title:hover { text-decoration: underline; }
    .title:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .agent { color: var(--accent-text); }
    .agent:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .tags { display: flex; flex: 0 0 auto; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
    .more { flex: 0 0 auto; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      .row { align-items: flex-start; flex-wrap: wrap; gap: 8px 12px; padding: 12px; }
      .copy { flex-basis: calc(100% - 56px); }
      .tags { justify-content: flex-start; order: 3; width: 100%; }
    }
  `],
})
export class MemorySavedRowComponent {
  @Input({ required: true }) memory!: MemorySummary;
  /** Display name of the assistant for an agent-scoped memory, or null when unknown. */
  @Input() agentName: string | null = null;
  /** Query params for the row link (detail scope and the list filters to keep). */
  @Input() openQuery: Record<string, string> = {};
  @Input() busy = false;
  /** The memory open in the drawer. */
  @Input() selected = false;
  @Output() readonly action = new EventEmitter<MemoryRowAction>();

  get updated(): string { return memoryUpdatedLabel(this.memory.updatedAt); }
  get statusPill(): string | null { return memoryStatusPill(this.memory.status); }
  get shortText(): string { return `"${memoryToastText(this.memory.currentRevision.content)}"`; }

  act(action: MemoryRowAction): void { this.action.emit(action); }
}
