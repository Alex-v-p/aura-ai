import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AuraInputDirective, ButtonComponent, FieldComponent, IconButtonComponent, IconComponent, MenuComponent, MenuItemComponent,
  MenuSeparatorComponent, MenuTriggerDirective, StatusMessageComponent,
} from '@aura/shared/ui';
import type { AgentProfile, WorkflowLimits, WorkflowSelector, WorkflowStep } from '@aura/aura-api-client';
import type { WorkflowAuthoringDraft } from './workflow-models';
import {
  APPROVAL_HELP, WORKFLOW_MAX_STEPS, assistantOptions, editorIds, selectorFromValue, selectorPhrase, selectorValue,
  sourceOptions, stepKindCopy, capitalize, type WorkflowProblem,
} from './workflow-editor-copy';

export type WorkflowStepMove = -1 | 1;

/**
 * One step of the workflow editor (WF-05, WF-06, WF-08): a summary card with Edit and a "More"
 * menu, or, when `expanded`, the editor for its kind. The parent owns the draft; every change
 * goes out through `changed` and is stored with `WorkflowStore.setSteps`.
 */
@Component({
  selector: 'aura-workflow-step-card',
  standalone: true,
  imports: [
    RouterLink, AuraInputDirective, ButtonComponent, FieldComponent, IconButtonComponent, IconComponent, MenuComponent, MenuItemComponent,
    MenuSeparatorComponent, MenuTriggerDirective, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.has-error]': 'hasError()', '[class.is-open]': 'expandedValue()', '[attr.data-step-index]': 'indexValue()' },
  template: `
    <span class="number" aria-hidden="true">{{ indexValue() + 1 }}</span>
    <div class="card">
      <div class="top">
        <div class="heading">
          <span class="kind"><aura-icon [name]="kind().icon" [size]="14" />{{ kind().label }}</span>
          <h3 [id]="ids.stepHeading(indexValue())" tabindex="-1">
            <span class="sr-only">Step {{ indexValue() + 1 }}: </span>{{ expandedValue() ? 'Step ' + (indexValue() + 1) + ' · ' + (isNewValue() ? 'New step' : 'Editing') : title() }}
          </h3>
        </div>
        @if (!readonlyValue()) {
          <div class="tools">
            @if (expandedValue()) {
              <button auraButton variant="ghost" size="sm" type="button" (click)="done.emit()">Done</button>
            } @else {
              <button auraButton variant="ghost" size="sm" type="button" (click)="edit.emit()" [attr.aria-label]="'Edit step ' + (indexValue() + 1)">Edit</button>
            }
            <button auraIconButton icon="ellipsis" size="sm" type="button" [auraMenuTriggerFor]="menu" [attr.aria-label]="'More for step ' + (indexValue() + 1) + ': move, duplicate, remove'"></button>
            <ng-template #menu>
              <aura-menu>
                <button auraMenuItem icon="chevron-up" type="button" [disabled]="indexValue() === 0" (triggered)="move.emit(-1)">Move up</button>
                <button auraMenuItem icon="chevron-down" type="button" [disabled]="indexValue() === total() - 1" (triggered)="move.emit(1)">Move down</button>
                <button auraMenuItem icon="copy" type="button" [disabled]="!canDuplicate()" (triggered)="duplicate.emit()">{{ duplicateLabel() }}</button>
                <aura-menu-separator />
                <button auraMenuItem icon="trash" tone="danger" type="button" (triggered)="remove.emit()">Remove step</button>
              </aura-menu>
            </ng-template>
          </div>
        }
      </div>

      @if (!expandedValue()) {
        @switch (stepValue().kind) {
          @case ('agent_run') {
            @if (instructions()) { <p class="quote aura-clamp-2">"{{ instructions() }}"</p> }
            <p class="meta"><span>Assistant: <b>{{ agentLabel() || 'not chosen yet' }}</b></span><span>Works from: <b>{{ sourcePhrase() }}</b></span></p>
          }
          @case ('owner_approval') {
            <p class="muted">The workflow pauses here until you approve or decline in Inbox.</p>
            <p class="meta"><span>If you decline, the run stops here and later steps don't run.</span></p>
          }
          @case ('wait_until') { <p class="meta"><span>Waits until: <b>{{ sourcePhrase() }}</b></span></p> }
          @case ('owner_notification') { <p class="meta"><span>Message: <b>{{ sourcePhrase() }}</b></span></p> }
        }
        @if (cardErrors().length) {
          <p class="card-error"><aura-icon name="circle-alert" [size]="16" />{{ cardErrors()[0].message }}</p>
        }
      } @else {
        <div class="editor">
          @switch (stepValue().kind) {
            @case ('agent_run') {
              <aura-field label="Assistant" [for]="ids.assistant(indexValue())" [error]="errorFor('assistant')" help="The assistant that does this step.">
                <select auraInput [id]="ids.assistant(indexValue())" [disabled]="agentsLoadingValue()" (change)="setAgent(eventValue($event))">
                  <option value="" [selected]="!agentRevisionId()">{{ agentsLoadingValue() ? 'Loading assistants…' : 'Choose an assistant' }}</option>
                  @if (unknownAgent()) { <option [value]="agentRevisionId()" selected>An earlier version of an assistant</option> }
                  @for (agent of agents(); track agent.revisionId) {
                    <option [value]="agent.revisionId" [disabled]="agent.disabled" [selected]="agent.revisionId === agentRevisionId()">{{ agent.name }}{{ agent.disabled ? ' (turned off)' : '' }}</option>
                  }
                </select>
              </aura-field>
              <p class="help-row">
                @if (hasTurnedOff()) { <span>Turned-off assistants can't be picked. Turn them on in Assistants.</span> }
                <span>Need a different one? <a routerLink="/agents/new">Create new assistant</a></span>
              </p>
              @if (agentsFailedValue()) {
                <aura-status-message tone="warning" title="Assistants couldn't load" live="polite">Your choice is kept. <button auraButton variant="ghost" size="sm" type="button" (click)="retryAgents.emit()">Try again</button></aura-status-message>
              }
              <aura-field label="What should it do?" [for]="ids.instructions(indexValue())" [error]="errorFor('instructions')" [help]="counter()">
                <textarea auraInput [id]="ids.instructions(indexValue())" rows="4" maxlength="4096" [value]="instructions()" (input)="setInstructions(eventValue($event))"></textarea>
              </aura-field>
              <aura-field label="What it works from" [for]="ids.source(indexValue())" [error]="errorFor('source')" help="Pick one of your Run inputs. Later steps can also use what earlier steps made.">
                <select auraInput [id]="ids.source(indexValue())" (change)="setSource(eventValue($event))">
                  <option value="" [selected]="!currentSource()">Choose what it works from</option>
                  @for (option of options(); track option.value) { <option [value]="option.value" [selected]="option.value === currentSource()">{{ option.label }}</option> }
                </select>
              </aura-field>
              <p class="muted small">The assistant has up to {{ agentMinutes() }} minutes. If it takes longer, the run stops here and nothing is sent.</p>
            }
            @case ('owner_approval') {
              <p class="muted">You approve or decline it in Inbox. {{ approvalHelp }}</p>
            }
            @case ('owner_notification') {
              <aura-field label="Message to send" [for]="ids.source(indexValue())" [error]="errorFor('source')" help="Choose a question from Run inputs or what an earlier step made. It's posted to Inbox › Updates.">
                <select auraInput [id]="ids.source(indexValue())" (change)="setSource(eventValue($event))">
                  <option value="" [selected]="!currentSource()">Choose what the message says</option>
                  @for (option of options(); track option.value) { <option [value]="option.value" [selected]="option.value === currentSource()">{{ option.label }}</option> }
                </select>
              </aura-field>
            }
            @case ('wait_until') {
              @if (!options().length) {
                <aura-status-message tone="info" title="No date-and-time questions yet" live="off">
                  Add a date-and-time question to Run inputs first.
                  <button auraButton variant="secondary" size="sm" type="button" icon="plus" (click)="addInstantInput.emit()">Add a date-and-time question</button>
                </aura-status-message>
              }
              <aura-field label="Wait until" [for]="ids.source(indexValue())" [error]="errorFor('source')" [help]="'Up to ' + waitDays() + ' days after the run starts. Only date-and-time answers, or an earlier wait, can be picked.'">
                <select auraInput [id]="ids.source(indexValue())" (change)="setSource(eventValue($event))">
                  <option value="" [selected]="!currentSource()">Choose when to wait until</option>
                  @for (option of options(); track option.value) { <option [value]="option.value" [selected]="option.value === currentSource()">{{ option.label }}</option> }
                </select>
              </aura-field>
            }
          }
          @for (problem of stepLevelErrors(); track problem.path) {
            <p class="card-error"><aura-icon name="circle-alert" [size]="16" />{{ problem.message }}</p>
          }
          <div class="editor-actions">
            <button auraButton variant="secondary" size="sm" type="button" (click)="done.emit()">Done</button>
            @if (canUndoValue()) { <button auraButton variant="ghost" size="sm" type="button" icon="undo" (click)="undo.emit()">Undo changes to this step</button> }
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: grid; gap: 14px; grid-template-columns: 32px minmax(0, 1fr); padding-bottom: 12px; position: relative; }
    :host::before { background: var(--border); bottom: 0; content: ''; left: 15px; position: absolute; top: 34px; width: 2px; }
    :host(:last-child)::before { display: none; }
    .number { align-items: center; background: var(--surface-sunken); border: 1px solid var(--border); border-radius: 999px; color: var(--text); display: flex; font-weight: 700; font-size: .875rem; height: 32px; justify-content: center; width: 32px; }
    :host(.has-error) .number { background: var(--danger-surface); border-color: var(--danger); color: var(--danger-text); }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-shadow: var(--shadow-sm); min-width: 0; padding: 16px 18px; }
    :host(.has-error) .card { border-left: 3px solid var(--danger); }
    :host(.is-open) .card { border-color: var(--accent); }
    .top { align-items: flex-start; display: flex; gap: 12px; justify-content: space-between; }
    .heading { min-width: 0; }
    .kind { align-items: center; color: var(--text-muted); display: inline-flex; font: var(--text-nav-section); gap: 6px; }
    h3 { font: var(--text-card-title); margin: 4px 0 0; overflow-wrap: anywhere; }
    h3:focus { outline: none; }
    h3:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .tools { align-items: center; display: flex; flex: 0 0 auto; gap: 4px; }
    .quote, .muted { color: var(--text-muted); font: var(--text-meta); margin: 6px 0 0; }
    .small { font: var(--text-meta); }
    .meta { color: var(--text-muted); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: 6px 18px; margin: 10px 0 0; }
    .meta b { color: var(--text); font-weight: 600; }
    .card-error { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); gap: 6px; margin: 10px 0 0; }
    .editor { display: flex; flex-direction: column; gap: 14px; margin-top: 14px; }
    .help-row { color: var(--text-muted); display: flex; flex-direction: column; font: var(--text-meta); gap: 2px; margin: -8px 0 0; }
    .editor-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    textarea { max-height: 15em; min-height: 6em; resize: vertical; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) { :host { grid-template-columns: minmax(0, 1fr); } :host::before, .number { display: none; } }
  `],
})
export class WorkflowStepCardComponent {
  readonly stepValue = signal<WorkflowStep>(undefined as unknown as WorkflowStep);
  @Input({ required: true }) set step(value: WorkflowStep) { this.stepValue.set(value); }
  readonly indexValue = signal<number>(undefined as unknown as number);
  @Input({ required: true }) set index(value: number) { this.indexValue.set(value); }
  readonly draftValue = signal<WorkflowAuthoringDraft>(undefined as unknown as WorkflowAuthoringDraft);
  @Input({ required: true }) set draft(value: WorkflowAuthoringDraft) { this.draftValue.set(value); }
  /** Limits of the saved version; the copy falls back to the documented defaults without one. */
  readonly limitsValue = signal<WorkflowLimits | null>(null);
  @Input() set limits(value: WorkflowLimits | null) { this.limitsValue.set(value); }
  readonly agentProfilesValue = signal<ReadonlyArray<AgentProfile>>([]);
  @Input() set agentProfiles(value: ReadonlyArray<AgentProfile>) { this.agentProfilesValue.set(value); }
  readonly agentsLoadingValue = signal<boolean>(false);
  @Input() set agentsLoading(value: boolean) { this.agentsLoadingValue.set(value); }
  readonly agentsFailedValue = signal<boolean>(false);
  @Input() set agentsFailed(value: boolean) { this.agentsFailedValue.set(value); }
  readonly expandedValue = signal<boolean>(false);
  @Input() set expanded(value: boolean) { this.expandedValue.set(value); }
  readonly isNewValue = signal<boolean>(false);
  @Input() set isNew(value: boolean) { this.isNewValue.set(value); }
  readonly canUndoValue = signal<boolean>(false);
  @Input() set canUndo(value: boolean) { this.canUndoValue.set(value); }
  readonly readonlyValue = signal<boolean>(false);
  @Input() set readonly(value: boolean) { this.readonlyValue.set(value); }
  /** Problems for this step only (already filtered by the parent, and only when they should show). */
  readonly problemsValue = signal<ReadonlyArray<WorkflowProblem>>([]);
  @Input() set problems(value: ReadonlyArray<WorkflowProblem>) { this.problemsValue.set(value); }

  @Output() readonly edit = new EventEmitter<void>();
  @Output() readonly done = new EventEmitter<void>();
  @Output() readonly undo = new EventEmitter<void>();
  @Output() readonly move = new EventEmitter<WorkflowStepMove>();
  @Output() readonly duplicate = new EventEmitter<void>();
  @Output() readonly remove = new EventEmitter<void>();
  @Output() readonly changed = new EventEmitter<WorkflowStep>();
  @Output() readonly addInstantInput = new EventEmitter<void>();
  @Output() readonly retryAgents = new EventEmitter<void>();

  readonly ids = editorIds;
  readonly approvalHelp = APPROVAL_HELP;
  readonly kind = computed(() => stepKindCopy(this.stepValue().kind));
  readonly total = computed(() => this.draftValue().steps.length);
  readonly agents = computed(() => assistantOptions(this.agentProfilesValue()));
  readonly hasTurnedOff = computed(() => this.agents().some((agent) => agent.disabled));
  readonly agentRevisionId = computed(() => { const step = this.stepValue(); return step.kind === 'agent_run' ? step.agentRevisionId : ''; });
  readonly agentMinutes = computed(() => Math.round((this.limitsValue()?.agentRunDeadlineSeconds ?? 300) / 60));
  readonly waitDays = computed(() => Math.round((this.limitsValue()?.waitHorizonSeconds ?? 2592000) / 86400));
  /** The chosen assistant's name, or null when it isn't in the loaded list. */
  readonly agentFound = computed(() => this.agents().find((agent) => agent.revisionId === this.agentRevisionId())?.name ?? null);
  readonly agentLabel = computed(() => {
    if (!this.agentRevisionId()) return '';
    const found = this.agentFound();
    if (found) return found;
    if (this.agentsLoadingValue()) return 'Loading assistants…';
    return this.agentsFailedValue() ? "An assistant (the list couldn't load)" : 'An earlier version of an assistant';
  });
  readonly unknownAgent = computed(() => !!this.agentRevisionId() && !this.agentsLoadingValue() && !this.agentFound());
  readonly instructions = computed(() => { const step = this.stepValue(); return step.kind === 'agent_run' ? step.instructions : ''; });
  readonly selector = computed<WorkflowSelector | undefined>(() => { const step = this.stepValue(); return step.kind === 'agent_run' ? step.input : step.kind === 'owner_notification' ? step.content : step.kind === 'wait_until' ? step.dueAt : undefined; });
  readonly currentSource = computed(() => selectorValue(this.selector()));
  readonly sourcePhrase = computed(() => { const value = this.currentSource(); return value ? capitalize(selectorPhrase(this.selector())) : 'not chosen yet'; });
  readonly options = computed(() => sourceOptions(this.draftValue(), this.indexValue(), this.stepValue().kind === 'wait_until' ? 'wait' : 'value'));
  readonly counter = computed(() => `${this.instructions().length.toLocaleString('en-GB')} / 4,096`);
  readonly canDuplicate = computed(() => this.stepValue().kind !== 'agent_run' && this.total() < WORKFLOW_MAX_STEPS);
  readonly duplicateLabel = computed(() => this.stepValue().kind === 'agent_run' ? 'Duplicate step (one assistant task per workflow)' : this.total() >= WORKFLOW_MAX_STEPS ? 'Duplicate step (8 of 8 used)' : 'Duplicate step');
  readonly hasError = computed(() => this.problemsValue().length > 0);
  readonly cardErrors = computed(() => this.problemsValue());
  readonly stepLevelErrors = computed(() => this.problemsValue().filter((problem) => problem.targetId === editorIds.stepHeading(this.indexValue())));
  readonly title = computed(() => {
    const step = this.stepValue();
    if (step.kind === 'agent_run') return this.agentFound() ? `${this.agentFound()} does a task` : 'An assistant does a task';
    if (step.kind === 'owner_approval') return 'Ask me to approve before going on';
    if (step.kind === 'wait_until') return this.currentSource() ? `Wait until ${selectorPhrase(this.selector())}` : 'Wait until a time';
    return this.currentSource() ? `Send me ${selectorPhrase(this.selector())}` : 'Send me an update';
  });

  errorFor(field: 'assistant' | 'instructions' | 'source'): string | null {
    const id = field === 'assistant' ? editorIds.assistant(this.indexValue()) : field === 'instructions' ? editorIds.instructions(this.indexValue()) : editorIds.source(this.indexValue());
    return this.problemsValue().find((problem) => problem.targetId === id)?.message ?? null;
  }

  setAgent(value: string): void { const step = this.stepValue(); if (step.kind === 'agent_run') this.changed.emit({ ...step, agentRevisionId: value }); }
  setInstructions(value: string): void { const step = this.stepValue(); if (step.kind === 'agent_run') this.changed.emit({ ...step, instructions: value }); }
  setSource(value: string): void {
    const step = this.stepValue();
    const selector = selectorFromValue(value) ?? { source: 'instance_input' as const, field: '' };
    if (step.kind === 'agent_run') this.changed.emit({ ...step, input: selector });
    else if (step.kind === 'owner_notification') this.changed.emit({ ...step, content: selector });
    else if (step.kind === 'wait_until') this.changed.emit({ ...step, dueAt: selector });
  }

  eventValue(event: Event): string { return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value; }
}
