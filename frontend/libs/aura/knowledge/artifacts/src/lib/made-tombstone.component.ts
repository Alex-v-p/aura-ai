import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Input, ViewChild, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, PillComponent, StatePanelComponent, StatusMessageComponent, type AuraPillTone } from '@aura/shared/ui';
import type { DeletedGeneratedArtifactTombstone } from './artifacts-models';
import { ArtifactsStore } from './artifacts-store';
import { deletedStatusLabel, kindLabel, supportReference } from './artifacts-view';

/**
 * A deleted item in the drawer (MADE-07): deleting, didn't finish, can't confirm, deleted.
 * The drawer title already reads "Deleted item"; content is never shown here.
 */
@Component({
  selector: 'aura-made-tombstone',
  standalone: true,
  imports: [RouterLink, ButtonComponent, PillComponent, StatePanelComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #focusTarget class="tombstone" tabindex="-1" role="group" aria-label="Deleted item">
      <div class="head">
        <span class="kind">{{ kind() }}</span>
        <aura-pill [tone]="pillTone()">{{ statusLabel() }}</aura-pill>
      </div>

      @switch (detail.contentState) {
        @case ('deletion_pending') {
          <aura-status-message tone="info" title="Deleting this item">Preview and download are off. Aura is finishing the cleanup.</aura-status-message>
          <a auraButton variant="secondary" class="back" routerLink="/artifacts">Back to Made by Aura</a>
        }
        @case ('deletion_failed') {
          <aura-status-message tone="danger" live="assertive" title="Deleting didn't finish">
            The content is hidden. Ask Aura to finish removing it.
            @if (detail.capabilities.canRetryCleanup) {
              <div class="actions">
                <button auraButton type="button" variant="primary" size="sm" data-testid="retry" [disabled]="store.saving()" [busy]="store.cleanupRunning() === 'retry'" (click)="retry()">{{ store.cleanupRunning() === 'retry' ? 'Retrying cleanup…' : 'Finish deleting' }}</button>
              </div>
            }
          </aura-status-message>
        }
        @case ('cleanup_unknown') {
          <aura-status-message tone="warning" title="Aura can't confirm the delete finished">
            The content is hidden and can't be opened. Check again before doing anything else.
            @if (detail.capabilities.canReconcileCleanup) {
              <div class="actions">
                <button auraButton type="button" variant="primary" size="sm" data-testid="reconcile" [disabled]="store.saving()" [busy]="store.cleanupRunning() === 'reconcile'" (click)="reconcile()">{{ store.cleanupRunning() === 'reconcile' ? 'Checking…' : 'Check again' }}</button>
              </div>
            }
          </aura-status-message>
        }
        @default {
          <aura-state-panel layout="centered" border="solid" icon="trash" [headingLevel]="3" title="This item was deleted" message="Research and chats that made it keep a placeholder.">
            <a auraButton variant="secondary" size="sm" routerLink="/artifacts">Back to Made by Aura</a>
          </aura-state-panel>
        }
      }

      <p class="sr-only" role="status">{{ busyText() }}</p>
      @if (store.cleanupError()) {
        <p class="error" role="alert" data-testid="cleanup-error">Aura couldn't confirm that worked. Nothing else changed; try again in a moment.</p>
      }

      <details class="advanced">
        <summary>Advanced</summary>
        <div class="advanced-body">
          <p class="small">Support reference <span class="mono">{{ reference() }}</span>@if (stuck()) {<span>. Share this if you contact support.</span>}</p>
          @if (stuck()) {
            <dl class="kv"><dt>Content state</dt><dd class="mono">{{ detail.contentState }}</dd></dl>
          }
        </div>
      </details>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tombstone { display: flex; flex-direction: column; gap: 16px; min-width: 0; overflow-wrap: anywhere; }
    .head { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .kind { color: var(--text-muted); font: var(--text-nav-section); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .back { align-self: flex-start; }
    .error { color: var(--danger-text); font: var(--text-label); margin: 0; }
    .advanced summary { border-radius: var(--r-sm); cursor: pointer; display: inline-flex; align-items: center; font: var(--text-label); min-height: 24px; }
    .advanced summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .advanced-body { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
    .small { font: var(--text-meta); margin: 0; }
    .mono { font-family: var(--font-mono); }
    .tombstone:focus { outline: none; }
    .tombstone:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; border-radius: var(--r-sm); }
    .kv { display: grid; font: var(--text-meta); gap: 4px 12px; grid-template-columns: minmax(0, 120px) minmax(0, 1fr); margin: 0; }
    .kv dt { color: var(--text-muted); }
    .kv dd { margin: 0; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (pointer: coarse) { .advanced summary { min-height: 44px; } }
  `],
})
export class MadeTombstoneComponent implements AfterViewInit {
  protected readonly store = inject(ArtifactsStore);

  @ViewChild('focusTarget', { read: ElementRef }) private focusTarget?: ElementRef<HTMLElement>;

  @Input({ required: true }) detail!: DeletedGeneratedArtifactTombstone;

  /**
   * After a delete the dialog and the Delete button are gone, so focus would fall to the page
   * body. Catch it here. Focus that already sits somewhere real (e.g. a deep link) is left alone.
   */
  ngAfterViewInit(): void {
    setTimeout(() => {
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) this.focusTarget?.nativeElement.focus();
    }, 0);
  }

  kind(): string { return kindLabel(this.detail.kind); }
  statusLabel(): string { return deletedStatusLabel(this.detail.contentState); }
  reference(): string { return supportReference(this.detail); }
  stuck(): boolean { return this.detail.contentState === 'deletion_failed' || this.detail.contentState === 'cleanup_unknown'; }

  pillTone(): AuraPillTone {
    const state = this.detail.contentState;
    return state === 'cleanup_unknown' ? 'warning' : state === 'deletion_failed' ? 'danger' : 'neutral';
  }

  busyText(): string {
    const running = this.store.cleanupRunning();
    return running === 'retry' ? 'Retrying cleanup…' : running === 'reconcile' ? 'Checking…' : '';
  }

  async retry(): Promise<void> {
    if (this.store.saving() || !this.detail.capabilities.canRetryCleanup) return;
    await this.store.retryCleanup();
  }

  async reconcile(): Promise<void> {
    if (this.store.saving() || !this.detail.capabilities.canReconcileCleanup) return;
    await this.store.reconcileCleanup();
  }
}
