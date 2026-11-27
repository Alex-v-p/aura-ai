import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import type { MemoryCandidateDetail, MemoryCandidateEdit, MemoryKind, MemoryScope } from '@aura/aura-api-client';
import { AuraInputDirective, ButtonComponent, FieldComponent, IconComponent, StatusMessageComponent } from '@aura/shared/ui';
import { APPROVAL_ACTIONS, KIND_OPTIONS, approvalAction, dateInputValue, validToFromInput, type ReviewApprovalAction } from './memory-review-labels';
import { MemoryReviewRelatedPickerComponent, type RelatedMemoryChoice } from './memory-review-related-picker.component';

export interface ReviewAgentOption { readonly id: string; readonly name: string }

type FieldErrors = Partial<Record<'content' | 'agent' | 'related' | 'confidence' | 'importance' | 'halfLife', string>>;

let nextFormId = 0;

/** Edit and keep (MEM-20): prefilled from the suggestion; who can use it stays visible, the rest is under Advanced. */
@Component({
  selector: 'aura-memory-review-edit-form',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent, IconComponent, MemoryReviewRelatedPickerComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="aura-card form" [attr.aria-labelledby]="id + '-h'" [attr.aria-busy]="saving ? 'true' : null" (submit)="submit($event)" novalidate>
      <h3 class="title" [id]="id + '-h'">Edit and keep</h3>
      @if (error) {
        <aura-status-message tone="danger" live="assertive" title="Couldn't keep this"><p class="banner-text">{{ error }} Your edits are still here.</p></aura-status-message>
      }
      <aura-field label="Memory" [for]="id + '-text'" [error]="errors().content ?? null">
        <textarea auraInput [id]="id + '-text'" name="content" rows="4" #text [value]="content()" (input)="content.set(text.value)"></textarea>
      </aura-field>
      <fieldset class="group">
        <legend class="legend">Who can use it</legend>
        <label class="option"><input type="radio" [name]="id + '-who'" value="user" [checked]="who() === 'user'" (change)="who.set('user')" /> All my assistants</label>
        <label class="option"><input type="radio" [name]="id + '-who'" value="agent" [checked]="who() === 'agent'" (change)="who.set('agent')" /> Only one assistant</label>
        @if (who() === 'agent') {
          <aura-field label="Assistant" [for]="id + '-agent'" [error]="errors().agent ?? null">
            <select auraInput [id]="id + '-agent'" #agent (change)="agentId.set(agent.value)">
              <option value="" [selected]="!agentId()">Choose an assistant</option>
              @for (option of agentOptions; track option.id) { <option [value]="option.id" [selected]="option.id === agentId()">{{ option.name }}</option> }
            </select>
          </aura-field>
        }
      </fieldset>
      <details class="advanced" #adv [open]="advancedOpen()" (toggle)="advancedOpen.set(adv.open)">
        <summary><aura-icon name="sliders" [size]="16" /> Advanced</summary>
        <div class="advanced-body">
          <aura-field label="What this does" [for]="id + '-action'">
            <select auraInput [id]="id + '-action'" #action (change)="setAction(action.value)">
              @for (option of actions; track option.value) { <option [value]="option.value" [selected]="option.value === actionValue()">{{ option.label }}</option> }
            </select>
          </aura-field>
          <aura-memory-review-related-picker [value]="related()" [required]="relatedRequired()" [error]="errors().related ?? null" (changed)="related.set($event)" />
          <div class="grid">
            <aura-field label="Type" [for]="id + '-kind'">
              <select auraInput [id]="id + '-kind'" #kind (change)="setKind(kind.value)">
                @for (option of kinds; track option.value) { <option [value]="option.value" [selected]="option.value === kindValue()">{{ option.label }}</option> }
              </select>
            </aura-field>
            <aura-field label="Valid until" [for]="id + '-valid'" help="Leave empty for no end." optional>
              <input auraInput type="date" [id]="id + '-valid'" #valid [value]="validTo()" (input)="validTo.set(valid.value)" />
            </aura-field>
            <aura-field label="How sure (%)" [for]="id + '-conf'" [error]="errors().confidence ?? null">
              <input auraInput type="number" inputmode="numeric" min="0" max="100" step="1" [id]="id + '-conf'" #conf [value]="confidence()" (input)="confidence.set(conf.value)" />
            </aura-field>
            <aura-field label="Importance (%)" [for]="id + '-imp'" [error]="errors().importance ?? null">
              <input auraInput type="number" inputmode="numeric" min="0" max="100" step="1" [id]="id + '-imp'" #imp [value]="importance()" (input)="importance.set(imp.value)" />
            </aura-field>
            <aura-field label="Stays fresh for (days)" [for]="id + '-life'" help="How long until Aura uses it less." [error]="errors().halfLife ?? null">
              <input auraInput type="number" inputmode="decimal" min="0.25" max="3650" step="0.25" [id]="id + '-life'" #life [value]="halfLife()" (input)="halfLife.set(life.value)" />
            </aura-field>
          </div>
        </div>
      </details>
      <div class="actions">
        <button auraButton type="button" variant="ghost" size="sm" [disabled]="saving" (click)="cancelled.emit()">Keep reviewing</button>
        <button auraButton type="submit" variant="primary" size="sm" icon="check" [busy]="saving" [disabled]="saving">{{ saving ? 'Keeping…' : error ? 'Try again' : 'Keep' }}</button>
      </div>
    </form>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .form { display: flex; flex-direction: column; gap: var(--space-4); }
    .title { font: var(--text-card-title); margin: 0; }
    .banner-text { margin: 0; }
    textarea { min-height: 96px; resize: vertical; }
    .group { border: 0; display: flex; flex-direction: column; gap: var(--space-2); margin: 0; min-width: 0; padding: 0; }
    .legend { font: var(--text-label); margin-bottom: var(--space-1); padding: 0; }
    .option { align-items: center; cursor: pointer; display: flex; gap: var(--space-2); min-height: 32px; }
    .option input { accent-color: var(--accent); height: 18px; margin: 0; width: 18px; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .advanced summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: inline-flex; font: var(--text-label); gap: var(--space-2); min-height: 32px; }
    .advanced summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .advanced-body { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-3); }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @media (max-width: 480px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
  `],
})
export class MemoryReviewEditFormComponent implements OnInit {
  @Input({ required: true }) candidate!: MemoryCandidateDetail;
  @Input() agentOptions: ReadonlyArray<ReviewAgentOption> = [];
  @Input() relatedText: string | null = null;
  @Input() saving = false;
  @Input() error: string | null = null;
  @Output() readonly kept = new EventEmitter<MemoryCandidateEdit>();
  @Output() readonly cancelled = new EventEmitter<void>();

  readonly id = `memory-edit-${nextFormId++}`;
  readonly actions = APPROVAL_ACTIONS;
  readonly kinds = KIND_OPTIONS;
  readonly content = signal('');
  readonly who = signal<'user' | 'agent'>('user');
  readonly agentId = signal('');
  readonly actionValue = signal<ReviewApprovalAction>('create');
  readonly kindValue = signal<MemoryKind>('semantic');
  readonly validTo = signal('');
  readonly related = signal<RelatedMemoryChoice | null>(null);
  readonly confidence = signal('');
  readonly importance = signal('');
  readonly halfLife = signal('');
  readonly errors = signal<FieldErrors>({});
  readonly relatedRequired = computed(() => this.actionValue() === 'supersede' || this.actionValue() === 'dispute');
  /** Synced with the disclosure; only forced open when an error is inside it. */
  readonly advancedOpen = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  ngOnInit(): void {
    const candidate = this.candidate;
    this.content.set(candidate.content ?? '');
    const scope = candidate.scope;
    this.who.set(scope?.type === 'agent' ? 'agent' : 'user');
    this.agentId.set(scope?.type === 'agent' ? scope.agentProfileId : '');
    this.actionValue.set(approvalAction(candidate.action));
    this.kindValue.set(candidate.kind ?? 'semantic');
    this.validTo.set(dateInputValue(candidate.validTo));
    this.related.set(candidate.relatedMemoryId ? { id: candidate.relatedMemoryId, text: this.relatedText } : null);
    this.confidence.set(String(Math.round(candidate.confidence * 100)));
    this.importance.set(String(Math.round((candidate.importance ?? 0.5) * 100)));
    this.halfLife.set(String(candidate.halfLifeDays ?? 30));
  }

  setAction(value: string): void { if (APPROVAL_ACTIONS.some((option) => option.value === value)) this.actionValue.set(value as ReviewApprovalAction); }
  setKind(value: string): void { if (KIND_OPTIONS.some((option) => option.value === value)) this.kindValue.set(value as MemoryKind); }

  submit(event: Event): void {
    event.preventDefault();
    if (this.saving) return;
    const errors: FieldErrors = {};
    const content = this.content().trim();
    if (!content) errors.content = 'Write what Aura should remember.';
    if (this.who() === 'agent' && !this.agentId()) errors.agent = 'Choose the assistant that can use it.';
    if (this.relatedRequired() && !this.related()) errors.related = 'Choose the memory this one changes.';
    const confidence = percent(this.confidence());
    if (confidence === null) errors.confidence = 'Use a number from 0 to 100.';
    const importance = percent(this.importance());
    if (importance === null) errors.importance = 'Use a number from 0 to 100.';
    const halfLife = Number(this.halfLife());
    if (!this.halfLife().trim() || !Number.isFinite(halfLife) || halfLife < 0.25 || halfLife > 3650) errors.halfLife = 'Use a number of days from 0.25 to 3650.';
    this.errors.set(errors);
    if (Object.keys(errors).length > 0) {
      if (errors.related || errors.confidence || errors.importance || errors.halfLife) this.advancedOpen.set(true);
      this.focusFirstInvalid(errors);
      return;
    }
    const scope: MemoryScope = this.who() === 'agent' ? { type: 'agent', agentProfileId: this.agentId() } : { type: 'user' };
    this.kept.emit({
      content, action: this.actionValue(), kind: this.kindValue(), scope,
      confidence: confidence ?? 0, importance: importance ?? 0, halfLifeDays: halfLife,
      validTo: this.validTo() === dateInputValue(this.candidate.validTo) ? this.candidate.validTo : validToFromInput(this.validTo()),
      relatedMemoryId: this.related()?.id ?? null,
    });
  }

  private focusFirstInvalid(errors: FieldErrors): void {
    const targets: ReadonlyArray<[keyof FieldErrors, string]> = [
      ['content', `#${this.id}-text`], ['agent', `#${this.id}-agent`], ['related', 'aura-memory-review-related-picker button'],
      ['confidence', `#${this.id}-conf`], ['importance', `#${this.id}-imp`], ['halfLife', `#${this.id}-life`],
    ];
    const selector = targets.find(([key]) => errors[key])?.[1];
    // After the disclosure opens and the error text renders.
    if (selector) setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), 0);
  }
}

function percent(value: string): number | null {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100 ? number / 100 : null;
}
