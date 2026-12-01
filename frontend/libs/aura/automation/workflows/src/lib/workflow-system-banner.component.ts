import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { workflowApiLoginHref } from './workflow-api';
import { WorkflowStore } from './workflow-store';

export type WorkflowBannerContext = 'list' | 'workflow' | 'run';
export type WorkflowSystemState = 'session' | 'unknown' | 'conflict' | 'stopped' | 'reconnecting';

/**
 * Picks the one page-wide state to show, most serious first (W2WfStatesSystem):
 * session ended, unknown outcome, changed somewhere else, live updates stopped,
 * then the quiet "Reconnecting…" text. Live updates that work show nothing.
 */
export function workflowSystemState(errorStatus: number | null, mutationOutcome: string, connectionState: string): WorkflowSystemState | null {
  if (errorStatus === 401) return 'session';
  if (mutationOutcome === 'unknown') return 'unknown';
  if (errorStatus === 409) return 'conflict';
  if (connectionState === 'unavailable') return 'stopped';
  if (connectionState === 'reconnecting') return 'reconnecting';
  return null;
}

const SESSION_COPY: Record<WorkflowBannerContext, string> = {
  list: 'Sign in again to see your workflows. Nothing was changed.',
  workflow: 'Sign in again to see this workflow. Nothing was changed.',
  run: 'Sign in again to see this run. Nothing was changed.',
};

/**
 * Drop-in banner for every /workflows page. It reads the shared WorkflowStore
 * (errorStatus, mutationOutcome, connectionState), so pages only choose the
 * wording context. `refreshed` fires after Refresh or Reconnect has reloaded
 * the latest state, for pages that keep their own copy of it.
 */
@Component({
  selector: 'aura-workflow-system-banner',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (state()) {
      @case ('session') {
        <aura-status-message tone="warning" title="Your session ended">
          <p class="banner-copy">{{ sessionCopy }}</p>
          <div class="banner-actions"><a auraButton variant="primary" size="sm" [href]="loginHref">Sign in again</a></div>
        </aura-status-message>
      }
      @case ('unknown') {
        <aura-status-message tone="warning" title="We're not sure your last change went through">
          <p class="banner-copy">Refresh to see the latest before trying again.</p>
          <div class="banner-actions"><button auraButton type="button" size="sm" icon="refresh" [busy]="busy()" (click)="refresh()">Refresh</button></div>
        </aura-status-message>
      }
      @case ('conflict') {
        <aura-status-message tone="warning" title="This workflow changed somewhere else">
          <p class="banner-copy">Refresh to get the latest. Copy anything you typed first.</p>
          <div class="banner-actions"><button auraButton type="button" size="sm" icon="refresh" [busy]="busy()" (click)="refresh()">Refresh</button></div>
        </aura-status-message>
      }
      @case ('stopped') {
        <aura-status-message tone="danger" title="Live updates stopped">
          <p class="banner-copy">This page won't update on its own. Your work is safe.</p>
          <div class="banner-actions"><button auraButton type="button" size="sm" icon="refresh" [busy]="busy()" (click)="reconnect()">Reconnect</button></div>
        </aura-status-message>
      }
      @case ('reconnecting') {
        <p class="quiet" role="status">Reconnecting…</p>
      }
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    :host(:empty) { display: none; }
    .banner-copy { margin: 2px 0 0; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .quiet { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class WorkflowSystemBannerComponent {
  @Input() context: WorkflowBannerContext = 'workflow';
  /** Where "Sign in again" brings the person back to. Defaults to the current address. */
  @Input() returnTo = '';
  @Output() readonly refreshed = new EventEmitter<void>();

  readonly store = inject(WorkflowStore);
  private readonly router = inject(Router, { optional: true });
  readonly busy = signal(false);
  readonly state = computed(() => workflowSystemState(this.store.errorStatus(), this.store.mutationOutcome(), this.store.connectionState()));

  get sessionCopy(): string { return SESSION_COPY[this.context] ?? SESSION_COPY.workflow; }
  get loginHref(): string { return workflowApiLoginHref(this.returnTo || this.router?.url || '/workflows'); }

  async refresh(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.store.reconcile(); } finally { this.busy.set(false); }
    this.refreshed.emit();
  }

  async reconnect(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.store.stopLive();
    try { await this.store.reconcile(); } finally { this.busy.set(false); }
    this.store.startLive();
    this.refreshed.emit();
  }
}
