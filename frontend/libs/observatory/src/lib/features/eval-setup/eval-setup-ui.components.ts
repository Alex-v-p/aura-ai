import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent,
  DialogComponent,
  ErrorStateComponent,
  IconComponent,
  LoadingStateComponent,
  StatusMessageComponent,
  type LoadingSkeleton,
} from '@aura/shared/ui';
import { EXPERIMENTS_BACK_LABEL, EXPERIMENTS_HUB_ROUTE, type ScopeStatus } from './eval-setup-wording';

// Decorator inputs/outputs (not input()/output()): the vitest JIT setup only sees decorator metadata.

/** "← Back to Experiments and baselines" above every evaluation setup page. */
@Component({
  selector: 'obs-eval-back-link',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="back" [routerLink]="to">
      <aura-icon name="arrow-left" [size]="16" />
      <span>{{ label }}</span>
    </a>
  `,
  styles: [`
    :host { display: block; }
    .back {
      align-items: center; border-radius: var(--r-sm); color: var(--text-muted); display: inline-flex;
      font: var(--text-label); gap: var(--space-2); min-height: 24px; padding: var(--space-1) 0; text-decoration: none;
    }
    .back:hover { color: var(--text); text-decoration: underline; }
    @media (pointer: coarse) { .back { min-height: 44px; } }
  `],
})
export class ObsEvalBackLinkComponent {
  @Input() to = EXPERIMENTS_HUB_ROUTE;
  @Input() label = EXPERIMENTS_BACK_LABEL;
}

/**
 * OBS-Q-15 confirm dialog (W2ObsQConfirm*, W2ObsQStatesExp3): What / Affects / What happens,
 * "Keep it" then the danger action. While working it shows "Working…" and can't be dismissed;
 * an error stays inside the dialog and the action button becomes "Try again".
 */
@Component({
  selector: 'obs-eval-confirm',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" [title]="title" size="sm" role="alertdialog" [dismissible]="!busy" (closed)="onClose()">
      <dl class="facts">
        <div><dt>What</dt><dd>{{ what }}</dd></div>
        @if (affects) { <div><dt>Affects</dt><dd>{{ affects }}</dd></div> }
        @if (consequence) { <div><dt>What happens</dt><dd>{{ consequence }}</dd></div> }
      </dl>
      @if (error) {
        <aura-status-message tone="danger" [title]="errorTitle" live="assertive">{{ error }}</aura-status-message>
      }
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="busy" (click)="onClose()">Keep it</button>
        <button auraButton type="button" variant="danger" [busy]="busy" [attr.aria-disabled]="busy ? 'true' : null" (click)="onConfirm()">
          {{ busy ? 'Working…' : error ? 'Try again' : confirmLabel }}
        </button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .facts { display: grid; gap: var(--space-3); margin: 0 0 var(--space-4); }
    .facts div { display: grid; gap: var(--space-1); }
    dt { color: var(--text-muted); font: var(--text-label); }
    dd { margin: 0; overflow-wrap: anywhere; }
  `],
})
export class ObsEvalConfirmDialogComponent {
  @Input() open = false;
  @Input({ required: true }) title = '';
  @Input({ required: true }) what = '';
  @Input() affects = '';
  @Input() consequence = '';
  @Input({ required: true }) confirmLabel = '';
  @Input() busy = false;
  /** Plain error text; keeps the dialog open with "Try again". */
  @Input() error: string | null = null;
  @Input() errorTitle = "Couldn't finish this";
  @Output() readonly confirmed = new EventEmitter<void>();
  @Output() readonly closed = new EventEmitter<void>();

  onConfirm(): void { if (!this.busy) this.confirmed.emit(); }
  onClose(): void { if (!this.busy) this.closed.emit(); }
}

/**
 * Loading / error / out-of-date frame for one list of the shared evaluation store. Projects the
 * list itself (including its empty state) once the list is loaded.
 */
@Component({
  selector: 'obs-eval-scope-state',
  standalone: true,
  imports: [ButtonComponent, ErrorStateComponent, LoadingStateComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (status.view) {
      @case ('loading') {
        <aura-loading-state [label]="loadingLabel" [skeleton]="skeleton" [count]="count" />
      }
      @case ('error') {
        <aura-error-state [title]="errorTitle" [message]="errorMessage" [headingLevel]="headingLevel" (retry)="retry.emit()" />
      }
      @default {
        @if (status.stale) {
          <aura-status-message tone="warning" title="This may be out of date">
            The latest update didn't come through. What you see was loaded earlier.
            <button auraButton type="button" size="sm" variant="secondary" class="inline-retry" (click)="retry.emit()">Try again</button>
          </aura-status-message>
        } @else if (status.partial) {
          <aura-status-message tone="info" title="Some items may be missing">
            The check service sent part of this list. What is shown is correct.
            <button auraButton type="button" size="sm" variant="secondary" class="inline-retry" (click)="retry.emit()">Try again</button>
          </aura-status-message>
        }
        <ng-content />
      }
    }
  `,
  styles: [`
    :host { display: grid; gap: var(--space-4); min-width: 0; }
    .inline-retry { margin-top: var(--space-2); }
  `],
})
export class ObsEvalScopeStateComponent {
  @Input({ required: true }) status: ScopeStatus = { view: 'loading', stale: false, partial: false };
  @Input() loadingLabel = 'Loading';
  @Input() errorTitle = "Couldn't load this list";
  @Input() errorMessage = 'Try again in a moment. Nothing was changed.';
  @Input() skeleton: LoadingSkeleton = 'row';
  @Input() count = 4;
  @Input() headingLevel: 2 | 3 = 2;
  @Output() readonly retry = new EventEmitter<void>();
}
