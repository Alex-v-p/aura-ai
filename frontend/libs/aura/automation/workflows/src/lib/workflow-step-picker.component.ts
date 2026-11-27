import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { ButtonComponent, IconButtonComponent, IconComponent, PillComponent } from '@aura/shared/ui';
import type { WorkflowStep } from '@aura/aura-api-client';
import type { WorkflowStepKind } from './workflow-models';
import { WORKFLOW_MAX_STEPS, WORKFLOW_STEP_KIND_COPY, editorIds } from './workflow-editor-copy';

/**
 * Add step (WF-07): a button that opens an inline picker of the four step kinds with plain
 * descriptions. The assistant task shows as used (one per workflow); at 8 steps the button is
 * off and the reason is next to it. Each kind is a shared `.aura-card.interactive` button; Escape
 * and Close fold the picker back with focus on "Add step".
 */
@Component({
  selector: 'aura-workflow-step-picker',
  standalone: true,
  imports: [ButtonComponent, IconButtonComponent, IconComponent, PillComponent],
  host: { '(keydown.escape)': 'onEscape($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <section class="picker" aria-labelledby="wf-picker-title">
        <div class="picker-head">
          <h3 id="wf-picker-title" tabindex="-1">Add a step: what happens next?</h3>
          <button auraIconButton icon="x" size="sm" type="button" aria-label="Close" (click)="close()"></button>
        </div>
        <ul class="kinds">
          @for (item of kinds; track item.kind) {
            <li>
              <button type="button" class="aura-card sm interactive kind" [disabled]="isUsed(item.kind)" [attr.aria-describedby]="'wf-kind-' + item.kind" (click)="pick(item.kind)">
                <aura-icon [name]="item.icon" [size]="20" />
                <span class="copy">
                  <strong>{{ item.label }}</strong>
                  <span [id]="'wf-kind-' + item.kind">{{ isUsed(item.kind) ? 'Already used in step ' + assistantStep() + '. A workflow can have one.' : item.description }}</span>
                </span>
                @if (isUsed(item.kind)) { <aura-pill tone="neutral" [dot]="false">Used</aura-pill> }
              </button>
            </li>
          }
        </ul>
        <p class="note">{{ stepsValue().length }} of {{ max }} steps used. The new step goes at the end; you can move it after.</p>
      </section>
    } @else {
      <div class="add">
        <button auraButton variant="secondary" size="sm" icon="plus" type="button" [id]="ids.addStep" [disabled]="full()" [attr.aria-describedby]="'wf-add-step-note'" (click)="openPicker()">Add step</button>
        <p class="note" id="wf-add-step-note">{{ full() ? max + ' of ' + max + ' steps. Remove a step to add another.' : stepsValue().length + ' of ' + max + ' steps used.' + (assistantStep() ? '' : ' One assistant task per workflow.') }}</p>
      </div>
    }
  `,
  styles: [`
    :host { display: block; margin-left: 46px; }
    .add { align-items: center; background: var(--surface); border: 1px dashed var(--control-border); border-radius: var(--r-md); display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; padding: 12px 14px; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .picker { background: var(--surface); border: 1px solid var(--accent); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: 12px; padding: 16px; }
    .picker-head { align-items: center; display: flex; justify-content: space-between; gap: 12px; }
    h3 { font: var(--text-card-title); margin: 0; }
    h3:focus { outline: none; }
    .kinds { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); list-style: none; margin: 0; padding: 0; }
    .kind { align-items: flex-start; cursor: pointer; display: flex; font: inherit; gap: 12px; min-height: 44px; text-align: left; width: 100%; }
    .kind:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .kind:disabled { cursor: not-allowed; opacity: .7; }
    .kind aura-icon { color: var(--accent-text); margin-top: 2px; }
    .copy { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .copy span { color: var(--text-muted); font: var(--text-meta); }
    @media (max-width: 760px) { :host { margin-left: 0; } }
  `],
})
export class WorkflowStepPickerComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly stepsValue = signal<ReadonlyArray<WorkflowStep>>(undefined as unknown as ReadonlyArray<WorkflowStep>);
  @Input({ required: true }) set steps(value: ReadonlyArray<WorkflowStep>) { this.stepsValue.set(value); }
  @Output() readonly picked = new EventEmitter<WorkflowStepKind>();

  readonly ids = editorIds;
  readonly max = WORKFLOW_MAX_STEPS;
  readonly kinds = WORKFLOW_STEP_KIND_COPY;
  readonly open = signal(false);
  readonly full = computed(() => this.stepsValue().length >= WORKFLOW_MAX_STEPS);
  readonly assistantStep = computed(() => this.stepsValue().findIndex((step) => step.kind === 'agent_run') + 1);

  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor() { inject(DestroyRef).onDestroy(() => { this.timers.forEach((timer) => clearTimeout(timer)); this.timers.clear(); }); }

  isUsed(kind: WorkflowStepKind): boolean { return kind === 'agent_run' && this.assistantStep() > 0; }

  openPicker(): void {
    if (this.full()) return;
    this.open.set(true);
    this.focusLater('#wf-picker-title');
  }

  close(): void {
    this.open.set(false);
    this.focusLater(`#${editorIds.addStep}`);
  }

  onEscape(event: Event): void { if (!this.open()) return; event.stopPropagation(); this.close(); }

  private focusLater(selector: string): void {
    const timer = setTimeout(() => { this.timers.delete(timer); this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(); }, 0);
    this.timers.add(timer);
  }

  pick(kind: WorkflowStepKind): void {
    if (this.isUsed(kind) || this.full()) return;
    this.open.set(false);
    this.picked.emit(kind);
  }
}
