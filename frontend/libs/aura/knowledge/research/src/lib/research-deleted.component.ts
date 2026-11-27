import { ChangeDetectionStrategy, Component, ElementRef, Input, OnChanges, SimpleChanges, ViewChild, computed, inject, signal } from '@angular/core';
import type { DeletedResearchTombstone } from '@aura/aura-api-client';
import { ButtonComponent, PillComponent, StatusMessageComponent } from '@aura/shared/ui';
import { ResearchActions } from './research-actions';
import { ResearchStore } from './research-store';
import { deletionView, depthLabel, formatDay, researchStatus, type DeletionView } from './research-view';

/**
 * Deleted research and cleanup states (RES-15): deleting, deleting didn't finish, can't confirm,
 * deleted. Cleanup buttons call the store's idempotent retry/reconcile (stable keys live there)
 * and appear only when the matching capability is true. The result is announced politely and
 * the status line takes focus so keyboard users land on it.
 */
@Component({
  selector: 'aura-research-deleted',
  standalone: true,
  imports: [PillComponent, ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="deleted">
      <div class="head">
        <aura-pill class="pill" [tone]="status().tone">{{ status().label }}</aura-pill>
        <h3 class="title">Deleted research</h3>
        @if (meta()) { <p class="meta">{{ meta() }}</p> }
      </div>

      <aura-status-message [tone]="view().tone" [title]="view().heading" live="polite">
        <p class="message">{{ view().message }}</p>
        @if (action(); as a) {
          <div class="actions">
            <button auraButton type="button" variant="primary" size="sm" [busy]="store.saving()" [disabled]="store.saving()" (click)="run(a.kind)">{{ a.label }}</button>
          </div>
        }
      </aura-status-message>

      <p #announcement class="announcement" role="status" aria-live="polite" tabindex="-1" [class.sr-only]="!announced()">{{ announced() }}</p>

      @if (showBack()) {
        <button auraButton type="button" variant="secondary" class="back" (click)="actions.close()">Back to Research</button>
      }

      <details class="advanced">
        <summary>Advanced</summary>
        <dl class="facts">
          <div class="fact">
            <dt>Support reference</dt>
            <dd><span class="mono">{{ view().supportReference }}</span>. Share this if you contact support.</dd>
          </div>
          <div class="fact">
            <dt>Content state</dt>
            <dd class="mono">{{ detail.contentState }}</dd>
          </div>
        </dl>
      </details>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .deleted { display: flex; flex-direction: column; gap: var(--space-4); }
    .head { display: flex; flex-direction: column; gap: var(--space-2); }
    .pill { align-self: flex-start; }
    .title { font: var(--text-section); margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .message { margin: var(--space-1) 0 0; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
    .announcement { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .announcement:empty { display: none; }
    .back { align-self: flex-start; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .advanced summary { border-radius: var(--r-sm); color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .facts { display: flex; flex-direction: column; gap: var(--space-2); margin: var(--space-3) 0 0; }
    .fact { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); }
    .fact dt { color: var(--text-muted); font: var(--text-meta); min-width: 140px; }
    .fact dd { font: var(--text-meta); margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
  `],
})
export class ResearchDeletedComponent implements OnChanges {
  protected readonly store = inject(ResearchStore);
  protected readonly actions = inject(ResearchActions);
  @Input({ required: true }) detail!: DeletedResearchTombstone;

  @ViewChild('announcement', { static: true }) private announcement?: ElementRef<HTMLElement>;

  private readonly current = signal<DeletedResearchTombstone | null>(null);
  protected readonly announced = signal('');

  protected readonly view = computed<DeletionView>(() => deletionView(this.current() ?? this.detail));
  protected readonly status = computed(() => researchStatus(this.current() ?? this.detail));
  protected readonly meta = computed(() => {
    const detail = this.current();
    if (!detail) return '';
    const day = formatDay(detail.updatedAt);
    return day ? `${depthLabel(detail.mode)} · deleted ${day}` : depthLabel(detail.mode);
  });
  /** The button only when the state offers it and the server allows it. */
  protected readonly action = computed(() => {
    const detail = this.current();
    const action = this.view().action;
    if (!detail || !action) return null;
    if (action.kind === 'retry_cleanup' && detail.capabilities.canRetryCleanup) return action;
    if (action.kind === 'reconcile_cleanup' && detail.capabilities.canReconcileCleanup) return action;
    return null;
  });
  protected readonly showBack = computed(() => {
    const state = this.current()?.contentState;
    return state === 'deletion_pending' || state === 'deleted';
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['detail']) {
      const previous = this.current();
      if (previous && previous.id !== this.detail?.id) this.announced.set('');
      this.current.set(this.detail ?? null);
    }
  }

  async run(kind: 'retry_cleanup' | 'reconcile_cleanup'): Promise<void> {
    if (this.store.saving()) return;
    this.announced.set(kind === 'retry_cleanup' ? 'Finishing the delete…' : 'Checking again…');
    const ok = kind === 'retry_cleanup' ? await this.store.retryCleanup() : await this.store.reconcileCleanup();
    if (this.store.signedOut()) return;
    if (!ok) {
      this.announced.set("Aura couldn't check the delete. Nothing changed. Try again in a moment.");
    } else {
      const latest = this.store.selected();
      const view = latest && latest.contentState !== 'active' ? deletionView(latest) : this.view();
      this.announced.set(`${view.heading}. ${view.message}`);
    }
    this.focusAnnouncement();
  }

  private focusAnnouncement(): void {
    setTimeout(() => { const element = this.announcement?.nativeElement; if (element?.isConnected) element.focus(); }, 0);
  }
}
