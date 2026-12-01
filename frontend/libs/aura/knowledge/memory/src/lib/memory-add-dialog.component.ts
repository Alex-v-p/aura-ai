import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, booleanAttribute, computed, effect, inject, signal,
} from '@angular/core';
import type { MemoryKind, MemoryScope } from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import {
  AuraInputDirective, AuraPreferencesService, AuraToastService, ButtonComponent, DialogComponent, FieldComponent, IconComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import {
  MEMORY_ADD_CERTAINTY, MEMORY_ADD_IMPORTANCE, MEMORY_ADD_KEEP, MEMORY_ADD_KINDS, MEMORY_CONTENT_MAX_LENGTH, MEMORY_MAX_HALF_LIFE_DAYS, MEMORY_MIN_HALF_LIFE_DAYS,
  canSaveMemoryDraft, choiceIdFor, clampHalfLife, clampUnit, emptyMemoryAddDraft, keepChoiceIdFor, type MemoryAddDraft,
} from './memory-add-support';
import { memoryCurrentReturnPath, memorySignInUrl } from './memory-sign-in';
import { MemoryStore } from './memory-store';

let nextAddDialogId = 0;
const COUNTER_FROM = MEMORY_CONTENT_MAX_LENGTH - 2000;
const MAX_TEXTAREA_PX = 260;

/**
 * Add memory (MEM-08): a form dialog over the Saved page. The parent owns `open` and
 * closes it on `(closed)`. After a confirmed save it shows the toast, emits `(created)` with the new
 * memory, then `(closed)`.
 * Saves through `MemoryStore.create`, which keeps one idempotency key per unchanged draft, so
 * "Save again" after an unconfirmed outcome never makes a copy.
 */
@Component({
  selector: 'aura-memory-add-dialog',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, IconComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" title="Add memory" size="md" [dismissible]="!submitting()" (closed)="cancel()">
      <form class="form" [id]="ids.form" novalidate (submit)="submit($event)">
        @if (authStatus() === 401) {
          <aura-status-message tone="danger" title="Your session ended" live="assertive">Your text was cleared to keep it private. <a [href]="signInUrl()">Sign in again</a></aura-status-message>
        } @else if (authStatus() === 403) {
          <aura-status-message tone="danger" title="You can't add memories" live="assertive">Only the owner of this Aura can add memories.</aura-status-message>
        } @else if (outcome() === 'unconfirmed') {
          <aura-status-message tone="warning" title="We're not sure this was saved" live="assertive">Your text is still here. Saving again is safe and won't create a duplicate.</aura-status-message>
        } @else if (outcome() === 'failed') {
          <aura-status-message tone="danger" title="Couldn't save this memory" live="assertive">{{ failureText() }}</aura-status-message>
        }

        <aura-field label="What should Aura remember?" [for]="ids.content" help="One fact or preference, in your own words." [error]="contentError()">
          <textarea #contentBox auraInput class="content" [id]="ids.content" name="content" rows="3" [attr.maxlength]="maxLength"
            [value]="draft().content" (input)="onContentInput($event)" [readOnly]="submitting()"></textarea>
        </aura-field>
        @if (draft().content.length >= counterFrom) {
          <p class="counter" aria-live="polite">{{ draft().content.length.toLocaleString('en') }} of {{ maxLength.toLocaleString('en') }} characters</p>
        }

        <fieldset class="who" [disabled]="submitting()">
          <legend>Who can use it</legend>
          <div class="options">
            <label class="option" [class.on]="draft().who === 'user'">
              <input type="radio" [name]="ids.who" value="user" [checked]="draft().who === 'user'" (change)="setWho('user')" />
              <span><b>All my assistants</b><span class="hint">Any assistant can bring it up</span></span>
            </label>
            <label class="option" [class.on]="draft().who === 'agent'" [class.off]="!hasAgents()">
              <input type="radio" [name]="ids.who" value="agent" [checked]="draft().who === 'agent'" [disabled]="!hasAgents()" (change)="setWho('agent')"
                [attr.aria-describedby]="hasAgents() ? null : ids.noAgents" />
              <span><b>Only one assistant</b><span class="hint">Kept private to it</span></span>
            </label>
          </div>
          @if (!hasAgents()) {
            <p class="meta" [id]="ids.noAgents">{{ agents.loading() ? 'Loading your assistants…' : "You don't have a turned-on assistant yet." }}</p>
          }
          @if (draft().who === 'agent') {
            <aura-field class="agent" label="Assistant" [for]="ids.agent">
              <select auraInput [id]="ids.agent" name="agent" (change)="patch({ agentProfileId: selectValue($event) })">
                @for (agent of agents.activeAgents(); track agent.id) {
                  <option [value]="agent.id" [selected]="agent.id === draft().agentProfileId">{{ agent.displayName }}</option>
                }
              </select>
            </aura-field>
          }
        </fieldset>

        <details class="advanced">
          <summary><aura-icon name="chevron-right" [size]="16" />Advanced</summary>
          <div class="grid">
            <aura-field label="Type" [for]="ids.kind">
              <select auraInput [id]="ids.kind" name="kind" [disabled]="submitting()" (change)="patch({ kind: kindValue($event) })">
                @for (kind of kinds(); track kind.value) { <option [value]="kind.value" [selected]="kind.value === draft().kind">{{ kind.label }}</option> }
              </select>
            </aura-field>
            <aura-field label="How sure are you" [for]="ids.confidence">
              <select auraInput [id]="ids.confidence" name="confidence" [disabled]="submitting()" (change)="pickNumber('confidence', certainty, $event)">
                @for (choice of certainty; track choice.id) { <option [value]="choice.id" [selected]="choice.id === confidenceId()">{{ choice.label }}</option> }
                @if (!confidenceId()) { <option value="" selected>Exact value ({{ draft().confidence }})</option> }
              </select>
            </aura-field>
            <aura-field label="Importance" [for]="ids.importance">
              <select auraInput [id]="ids.importance" name="importance" [disabled]="submitting()" (change)="pickNumber('importance', importanceChoices, $event)">
                @for (choice of importanceChoices; track choice.id) { <option [value]="choice.id" [selected]="choice.id === importanceId()">{{ choice.label }}</option> }
                @if (!importanceId()) { <option value="" selected>Exact value ({{ draft().importance }})</option> }
              </select>
            </aura-field>
            <aura-field label="How long to keep" [for]="ids.keep">
              <select auraInput [id]="ids.keep" name="keep" [disabled]="submitting()" (change)="pickKeep($event)">
                @for (choice of keep; track choice.id) { <option [value]="choice.id" [selected]="choice.id === keepId()">{{ choice.label }}</option> }
                @if (!keepId()) { <option value="" selected>Exact value ({{ draft().halfLifeDays }} days)</option> }
              </select>
            </aura-field>
          </div>
          @if (technical()) {
            <div class="grid exact">
              <aura-field label="Confidence (0 to 1)" [for]="ids.confidenceExact">
                <input auraInput type="number" [id]="ids.confidenceExact" min="0" max="1" step="0.01" [value]="draft().confidence" [disabled]="submitting()"
                  (change)="patch({ confidence: clampUnit(numberValue($event)) })" />
              </aura-field>
              <aura-field label="Importance (0 to 1)" [for]="ids.importanceExact">
                <input auraInput type="number" [id]="ids.importanceExact" min="0" max="1" step="0.01" [value]="draft().importance" [disabled]="submitting()"
                  (change)="patch({ importance: clampUnit(numberValue($event)) })" />
              </aura-field>
              <aura-field label="Half-life in days" [for]="ids.halfLifeExact">
                <input auraInput type="number" [id]="ids.halfLifeExact" [min]="minHalfLife" [max]="maxHalfLife" step="0.25" [value]="draft().halfLifeDays" [disabled]="submitting()"
                  (change)="patch({ halfLifeDays: clampHalfLife(numberValue($event)) })" />
              </aura-field>
            </div>
          }
        </details>
      </form>
      <div dialogActions>
        <button auraButton type="button" [disabled]="submitting()" (click)="cancel()">Cancel</button>
        @if (authStatus() !== 403) {
          <button auraButton variant="primary" type="submit" [attr.form]="ids.form" [busy]="submitting()" [disabled]="!canSave() || submitting()">{{ saveLabel() }}</button>
        }
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .form { display: flex; flex-direction: column; gap: var(--space-4); }
    .content { line-height: 1.5; max-height: ${MAX_TEXTAREA_PX}px; min-height: 88px; resize: vertical; }
    .counter { color: var(--text-muted); font: var(--text-meta); margin: calc(var(--space-2) * -1) 0 0; text-align: right; }
    .who { border: 0; display: flex; flex-direction: column; gap: var(--space-2); margin: 0; min-width: 0; padding: 0; }
    legend { color: var(--text); font: var(--text-label); margin-bottom: 6px; padding: 0; }
    .options { display: grid; gap: var(--space-2); grid-template-columns: 1fr 1fr; }
    .option { align-items: flex-start; background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-md); box-sizing: border-box; cursor: pointer; display: flex; gap: var(--space-2); min-height: 44px; padding: var(--space-3); }
    .option:hover { background: var(--surface-subtle); }
    .option.on { background: var(--accent-subtle); border-color: var(--accent); }
    .option.off { cursor: not-allowed; opacity: .6; }
    .option input { accent-color: var(--accent); flex: 0 0 auto; height: 16px; margin: 3px 0 0; width: 16px; }
    .option:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
    .option b { color: var(--text); display: block; font: var(--text-label); }
    .hint { color: var(--text-muted); display: block; font: var(--text-meta); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .agent { margin-top: var(--space-1); }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .advanced summary { align-items: center; border-radius: var(--r-sm); color: var(--text); cursor: pointer; display: inline-flex; font: var(--text-label); gap: 6px; list-style: none; min-height: 32px; }
    .advanced summary::-webkit-details-marker { display: none; }
    .advanced[open] summary aura-icon { transform: rotate(90deg); }
    .grid { display: grid; gap: var(--space-3); grid-template-columns: 1fr 1fr; margin-top: var(--space-3); }
    @media (max-width: 760px) { .options, .grid { grid-template-columns: 1fr; } }
    @media (prefers-reduced-motion: no-preference) { .advanced summary aura-icon { transition: transform .15s ease-out; } }
  `],
})
export class MemoryAddDialogComponent implements OnChanges {
  readonly store = inject(MemoryStore);
  readonly agents = inject(AgentStore);
  private readonly toast = inject(AuraToastService);
  private readonly preferences = inject(AuraPreferencesService);

  @Input({ transform: booleanAttribute }) open = false;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly created = new EventEmitter<{ id: string; scope: MemoryScope }>();

  private readonly uid = nextAddDialogId++;
  readonly ids = {
    form: `memory-add-form-${this.uid}`, content: `memory-add-content-${this.uid}`, who: `memory-add-who-${this.uid}`, agent: `memory-add-agent-${this.uid}`,
    noAgents: `memory-add-no-agents-${this.uid}`, kind: `memory-add-kind-${this.uid}`, confidence: `memory-add-confidence-${this.uid}`,
    importance: `memory-add-importance-${this.uid}`, keep: `memory-add-keep-${this.uid}`, confidenceExact: `memory-add-confidence-exact-${this.uid}`,
    importanceExact: `memory-add-importance-exact-${this.uid}`, halfLifeExact: `memory-add-half-life-exact-${this.uid}`,
  };
  readonly certainty = MEMORY_ADD_CERTAINTY;
  readonly importanceChoices = MEMORY_ADD_IMPORTANCE;
  readonly keep = MEMORY_ADD_KEEP;
  readonly maxLength = MEMORY_CONTENT_MAX_LENGTH;
  readonly counterFrom = COUNTER_FROM;
  readonly minHalfLife = MEMORY_MIN_HALF_LIFE_DAYS;
  readonly maxHalfLife = MEMORY_MAX_HALF_LIFE_DAYS;
  readonly clampUnit = clampUnit;
  readonly clampHalfLife = clampHalfLife;

  readonly draft = signal<MemoryAddDraft>(emptyMemoryAddDraft());
  readonly submitting = signal(false);
  readonly technical = computed(() => this.preferences.showTechnicalDetails());
  readonly kinds = computed(() => MEMORY_ADD_KINDS.filter((kind) => !kind.technical || this.technical() || this.draft().kind === kind.value));
  readonly hasAgents = computed(() => this.agents.activeAgents().length > 0);
  readonly outcome = computed(() => this.store.createOutcome());
  /** 401/403 from this dialog's own create call only, so an older failure elsewhere can't block it. */
  readonly authStatus = signal<401 | 403 | null>(null);
  readonly canSave = computed(() => canSaveMemoryDraft(this.draft()) && this.authStatus() === null);
  readonly confidenceId = computed(() => choiceIdFor(MEMORY_ADD_CERTAINTY, this.draft().confidence));
  readonly importanceId = computed(() => choiceIdFor(MEMORY_ADD_IMPORTANCE, this.draft().importance));
  readonly keepId = computed(() => keepChoiceIdFor(this.draft()));
  readonly contentError = computed(() => this.draft().content.length > MEMORY_CONTENT_MAX_LENGTH ? 'This is too long. Split it into smaller memories.' : null);
  readonly saveLabel = computed(() => this.submitting() ? 'Saving…' : this.outcome() === 'unconfirmed' ? 'Save again' : this.outcome() === 'failed' ? 'Try again' : 'Save');
  readonly failureText = computed(() => {
    const notice = this.store.notice();
    // Keep the store's specific reason (busy, unavailable, changed elsewhere) when it has one.
    return notice && !notice.startsWith('We could not save that memory') ? `${notice} Your text is still here.` : 'Your text is still here. Try again in a moment.';
  });

  private readonly initialResetEpoch = this.store.resetEpoch();
  @ViewChild('contentBox') private readonly contentBox?: ElementRef<HTMLTextAreaElement>;

  constructor() {
    // A session reset means another principal may be signed in: drop the private draft.
    effect(() => { if (this.store.resetEpoch() !== this.initialResetEpoch) { this.draft.set(emptyMemoryAddDraft()); this.submitting.set(false); } });
  }

  ngOnChanges(changes: SimpleChanges): void {
    const change = changes['open'];
    if (change && this.open && !change.previousValue) this.startFresh();
  }

  patch(next: Partial<MemoryAddDraft>): void { this.draft.update((draft) => ({ ...draft, ...next })); }

  setWho(who: 'user' | 'agent'): void {
    const agentProfileId = who === 'agent' ? (this.draft().agentProfileId || this.agents.activeAgents()[0]?.id || '') : this.draft().agentProfileId;
    this.patch({ who, agentProfileId });
  }

  onContentInput(event: Event): void {
    const area = event.target as HTMLTextAreaElement;
    this.patch({ content: area.value });
    // Grow with the text up to about ten lines, then scroll.
    area.style.height = 'auto';
    area.style.height = `${Math.min(area.scrollHeight, MAX_TEXTAREA_PX)}px`;
  }

  selectValue(event: Event): string { return (event.target as HTMLSelectElement).value; }
  numberValue(event: Event): number { return (event.target as HTMLInputElement).valueAsNumber; }
  kindValue(event: Event): MemoryKind { return this.selectValue(event) as MemoryKind; }

  signInUrl(): string { return memorySignInUrl(memoryCurrentReturnPath()); }

  pickNumber(field: 'confidence' | 'importance', choices: ReadonlyArray<{ readonly id: string; readonly value: number }>, event: Event): void {
    const choice = choices.find((item) => item.id === this.selectValue(event));
    if (!choice) return;
    if (field === 'confidence') this.patch({ confidence: choice.value }); else this.patch({ importance: choice.value });
  }

  pickKeep(event: Event): void {
    const choice = MEMORY_ADD_KEEP.find((item) => item.id === this.selectValue(event));
    if (choice) this.patch({ halfLifeDays: choice.halfLifeDays, pin: choice.pin });
  }

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canSave() || this.submitting()) return;
    const draft = this.draft();
    const scope: MemoryScope = draft.who === 'agent' ? { type: 'agent', agentProfileId: draft.agentProfileId.trim() } : { type: 'user' };
    this.submitting.set(true);
    try {
      const saved = await this.store.create({
        content: draft.content.trim(), kind: draft.kind, scope, confidence: clampUnit(draft.confidence), importance: clampUnit(draft.importance), halfLifeDays: clampHalfLife(draft.halfLifeDays),
      });
      const status = saved ? null : this.store.lastErrorStatus();
      this.authStatus.set(status === 401 || status === 403 ? status : null);
      const detail = this.store.selected();
      if (!saved || !detail) return;
      // Create has no pin field: "Until I delete it" pins the new memory right after.
      const pinFailed = draft.pin ? !(await this.store.setPinned(true)) : false;
      this.toast.show(pinFailed
        ? { message: "Memory saved, but it couldn't be pinned. Pin it from its menu.", tone: 'neutral' }
        : { message: 'Memory saved.', tone: 'success' });
      this.draft.set(emptyMemoryAddDraft());
      this.created.emit({ id: detail.id, scope: detail.scope });
      this.closed.emit();
    } finally {
      this.submitting.set(false);
    }
  }

  cancel(): void {
    if (this.submitting()) return;
    this.store.cancelCreateDraft();
    this.draft.set(emptyMemoryAddDraft());
    this.closed.emit();
  }

  private startFresh(): void {
    this.store.cancelCreateDraft();
    this.draft.set(emptyMemoryAddDraft());
    this.authStatus.set(null);
    // Start in the text box rather than on the dialog's close button.
    setTimeout(() => this.contentBox?.nativeElement.focus());
  }
}
