import { ChangeDetectionStrategy, Component, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '@aura/shared/ui';
import { ConversationStore } from '../../conversation-store';
import { stepViews, stepsSummary } from './thread-copy';

const VISIBLE_STEPS = 5;

/** CHAT-08: the one-line work steps summary, with the steps and model thinking one click away. */
@Component({
  selector: 'aura-chat-work-steps',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (steps().length || thinking()) {
      <div class="steps" [class.is-live]="liveValue()">
        <div class="steps-line">
          @if (waiting()) {
            <aura-icon name="clock" [size]="16" class="tone-waiting" />
          } @else if (liveValue()) {
            <aura-icon name="loader" [size]="16" class="spin" />
          } @else {
            <aura-icon [name]="failedCount() ? 'circle-alert' : 'check'" [size]="16" [class.tone-done]="!failedCount()" [class.tone-failed]="failedCount() > 0" />
          }
          <span class="steps-summary">{{ summary() }}</span>
          <button type="button" class="link-button" [attr.aria-expanded]="expanded()" [attr.aria-controls]="listId()" (click)="toggle()">
            {{ expanded() ? 'Hide steps' : 'Show steps' }}
          </button>
        </div>
        @if (expanded()) {
          <div class="steps-detail" [id]="listId()">
            @if (steps().length) {
              <ol class="steps-list">
                @for (step of visibleSteps(); track step.key) {
                  <li class="step" [class.is-failed]="step.tone === 'failed'" [class.is-waiting]="step.tone === 'waiting'">
                    <span class="step-label">{{ step.label }}</span>
                    @if (step.detail) { <span class="step-detail">{{ step.detail }}</span> }
                    @if (step.tone === 'waiting') { <a class="link-button" routerLink="/approvals">Open in Inbox</a> }
                  </li>
                }
              </ol>
              @if (hiddenCount() > 0) {
                <button type="button" class="link-button" (click)="showAll.set(true)">Show {{ hiddenCount() }} more {{ hiddenCount() === 1 ? 'step' : 'steps' }}</button>
              }
            }
            @if (thinking(); as text) {
              <details class="thinking" [open]="liveValue()">
                <summary>Model thinking</summary>
                <pre class="thinking-text">{{ text }}</pre>
              </details>
            }
          </div>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .steps { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); padding: var(--space-2) var(--space-3); }
    .steps-line { display: flex; align-items: center; gap: var(--space-2); min-height: 32px; font: var(--text-meta); color: var(--text); }
    .steps-summary { flex: 1; min-width: 0; }
    .tone-done { color: var(--success); }
    .tone-failed { color: var(--warning); }
    .tone-waiting { color: var(--warning); }
    .link-button { display: inline-flex; align-items: center; min-height: 24px; padding: 2px var(--space-1); border: 0; border-radius: var(--r-sm); background: none; font: var(--text-meta); color: var(--accent-text); cursor: pointer; white-space: nowrap; text-decoration: none; }
    .link-button:hover { background: var(--surface-subtle); }
    .steps-detail { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-2) 0 var(--space-1); }
    .steps-list { margin: 0; padding: 0 0 0 var(--space-6); display: flex; flex-direction: column; gap: var(--space-1); font: var(--text-meta); }
    .step { color: var(--text); }
    .step-detail { color: var(--text-muted); margin-left: var(--space-2); }
    .step.is-failed .step-detail { color: var(--warning-text); }
    .thinking summary { cursor: pointer; font: var(--text-meta); color: var(--text-muted); min-height: 24px; }
    .thinking-text { margin: var(--space-2) 0 0; padding: var(--space-2) var(--space-3); background: var(--surface-subtle); border-radius: var(--r-sm); font: var(--text-meta); font-family: var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-muted); max-height: 240px; overflow: auto; }
    .spin { animation: spin 1s linear infinite; display: inline-flex; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
    @media (pointer: coarse) { .link-button { min-height: 44px; } }
  `],
})
export class ChatWorkStepsComponent {
  // Decorator inputs (not signal inputs) so the component also binds in JIT component tests.
  @Input({ required: true }) set runId(value: string) { this.runIdValue.set(value); }
  /** True while this run is still answering. */
  @Input() set live(value: boolean) { this.liveValue.set(value); }
  readonly runIdValue = signal('');
  readonly liveValue = signal(false);
  private readonly store = inject(ConversationStore);
  readonly expanded = signal(false);
  readonly showAll = signal(false);

  readonly steps = computed(() => stepViews(this.store.toolActivitiesForRun(this.runIdValue())));
  readonly thinking = computed(() => this.store.thinkingForRun(this.runIdValue())?.text || null);
  readonly waiting = computed(() => this.steps().some((step) => step.tone === 'waiting'));
  readonly failedCount = computed(() => this.steps().filter((step) => step.tone === 'failed').length);
  readonly summary = computed(() => this.steps().length ? stepsSummary(this.steps(), this.liveValue()) : this.liveValue() ? 'Working on it' : 'Model thinking');
  readonly visibleSteps = computed(() => this.showAll() ? this.steps() : this.steps().slice(0, VISIBLE_STEPS));
  readonly hiddenCount = computed(() => Math.max(0, this.steps().length - this.visibleSteps().length));
  readonly listId = computed(() => `steps-${this.runIdValue()}`);

  constructor() {
    // A step that needs the owner's OK opens the list so the request is not hidden.
    effect(() => { if (this.waiting()) untracked(() => this.expanded.set(true)); });
  }

  toggle(): void { this.expanded.update((value) => !value); }
}
