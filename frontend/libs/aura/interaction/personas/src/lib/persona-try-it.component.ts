import { ChangeDetectionStrategy, Component, Input, booleanAttribute, computed, effect, inject, signal } from '@angular/core';
import { AuraInputDirective, AuraPreferencesService, ButtonComponent, FieldComponent, IconComponent, SkeletonComponent } from '@aura/shared/ui';
import { previewContextFingerprint, type PersonaDraft, type PersonaPreviewRequest } from './persona-models';
import { PersonaStore } from './persona-store';
import { sessionProblemFromStatus } from './persona-list-support';
import { TRY_IT_COPY, TRY_IT_DETAIL_COPY, previewDraftFor, tryItInputError, type TryItContext } from './persona-try-it-state';

let nextTryItId = 0;

/**
 * "Try it" box (PERS-03 on /personas/new, PERS-07 on /personas/:id): a test message, a sample
 * reply labelled Not saved, and the preview model under Advanced. Runs on the given draft only;
 * nothing is stored. Uses PersonaStore.preview / previewResultFor / previewLoading / models.
 *
 * `<aura-persona-try-it context="detail" [draft]="draft()" [disabled]="persona.status === 'disabled'" />`
 * Safe inside a parent <form>: it has no form of its own and Enter in the box runs Try.
 */
@Component({
  selector: 'aura-persona-try-it',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent, IconComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="try" [attr.aria-labelledby]="headingId" data-persona-try-it>
      <div class="try-head">
        @if (headingLevelValue() === 2) { <h2 class="try-title" [id]="headingId">Try it</h2> } @else { <h3 class="try-title" [id]="headingId">Try it</h3> }
        <span class="tag">{{ isOptional() ? 'Optional · Not saved' : 'Not saved' }}</span>
      </div>
      <p class="intro">{{ intro() }} It doesn't use your chats, memory or files.</p>

      @if (disabledValue()) {
        <p class="note" data-try-it-disabled><aura-icon name="info" [size]="16" />{{ disabledMessageValue() }}</p>
      } @else if (noModels()) {
        <p class="note" data-try-it-no-models><aura-icon name="info" [size]="16" />{{ noModelsCopy() }}</p>
      }

      <div class="ask">
        <label class="ask-label" [for]="promptId">Test message</label>
        <div class="ask-row">
          <input auraInput class="ask-input" type="text" autocomplete="off" maxlength="32768" [id]="promptId"
            [value]="prompt()" [disabled]="inputBlocked()" [attr.placeholder]="copy.placeholder"
            [attr.aria-invalid]="inputError() ? 'true' : null" [attr.aria-describedby]="inputError() ? inputErrorId : null"
            (input)="onPromptInput($event)" (keydown.enter)="onEnter($event)" />
          <button auraButton type="button" [busy]="loading()" [disabled]="tryBlocked()" (click)="run()">Try</button>
        </div>
        @if (inputError(); as message) { <p class="err" [id]="inputErrorId" role="alert"><aura-icon name="circle-alert" [size]="16" />{{ message }}</p> }
      </div>

      <div class="conversation" aria-live="polite">
        @if (loading()) {
          <p class="bub me"><span class="sr-only">Your test message: </span>{{ sentPrompt() }}</p>
          <div class="bub ai writing"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>{{ copy.writing }}</span></div>
        } @else if (result(); as sample) {
          <p class="bub me"><span class="sr-only">Your test message: </span>{{ sentPrompt() }}</p>
          <div class="bub ai reply" role="region" tabindex="0" [attr.aria-label]="'Sample reply, not saved'" data-try-it-reply>{{ sample.content }}</div>
          <p class="fine">{{ copy.sampleNote }}@if (showTechnical()) { <span class="tech"> Model: {{ sample.modelId }}</span> }</p>
          @if (stale()) { <p class="fine">{{ copy.stale }}</p> }
        } @else if (failed(); as message) {
          <p class="err" role="alert" data-try-it-error><aura-icon name="circle-alert" [size]="16" />{{ message }}</p>
        }
      </div>

      <details class="advanced" [open]="advancedOpen()" (toggle)="onAdvancedToggle($event)">
        <summary><aura-icon name="sliders" [size]="16" />Advanced</summary>
        <div class="advanced-body">
          @if (modelsLoading()) {
            <span class="sr-only" role="status">Loading models…</span><div aria-busy="true"><aura-skeleton variant="line" width="60%" /></div>
          } @else if (modelsError()) {
            <p class="err"><aura-icon name="circle-alert" [size]="16" />{{ modelsFailedCopy() }}</p>
            <div><button auraButton type="button" size="sm" icon="refresh" (click)="retryModels()">Try loading models again</button></div>
          } @else if (noModels()) {
            <p class="fine">No models can be used for previews right now.</p>
          } @else {
            <aura-field label="Model for this preview" [for]="modelFieldId" help="Only changes this test. Assistants keep their own model.">
              <select auraInput [id]="modelFieldId" (change)="onModelChange($event)">
                @for (model of models(); track model.id) { <option [value]="model.id" [selected]="model.id === modelId()">{{ model.displayName }}</option> }
              </select>
            </aura-field>
          }
        </div>
      </details>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .try { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); }
    .try-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); justify-content: space-between; }
    .try-title { font: var(--text-card-title); margin: 0; }
    .tag, .fine { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .intro { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .note { align-items: flex-start; color: var(--text-muted); display: flex; font: var(--text-meta); gap: 6px; margin: 0; }
    .note aura-icon, .err aura-icon { flex: 0 0 auto; margin-top: 1px; }
    .ask { display: flex; flex-direction: column; gap: 6px; }
    .ask-label { font: var(--text-label); }
    .ask-row { display: flex; gap: var(--space-2); }
    .ask-input { flex: 1 1 auto; min-width: 0; }
    .err { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); gap: 6px; margin: 0; }
    .conversation { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .conversation:empty { display: none; }
    .bub { border-radius: var(--r-md); box-sizing: border-box; font: var(--text-body); font-size: .875rem; margin: 0; max-width: 90%; overflow-wrap: anywhere; padding: 10px 14px; white-space: pre-wrap; }
    .bub.me { align-self: flex-end; background: var(--accent-subtle); color: var(--text); }
    .bub.ai { align-self: flex-start; background: var(--surface); border: 1px solid var(--border); }
    .reply { max-height: 240px; overflow: auto; }
    .writing { align-items: center; color: var(--text-muted); display: flex; gap: var(--space-2); }
    .dots { display: inline-flex; gap: 4px; }
    .dots i { background: var(--text-muted); border-radius: 999px; display: block; height: 6px; width: 6px; }
    @media (prefers-reduced-motion: no-preference) {
      .dots i { animation: try-dot 1.2s ease-in-out infinite; }
      .dots i:nth-child(2) { animation-delay: .15s; }
      .dots i:nth-child(3) { animation-delay: .3s; }
      @keyframes try-dot { 0%, 80%, 100% { opacity: .35; } 40% { opacity: 1; } }
    }
    .tech { font-family: var(--font-mono); }
    .advanced summary { align-items: center; border-radius: var(--r-sm); color: var(--text); cursor: pointer; display: inline-flex; font: var(--text-label); gap: 6px; min-height: 32px; }
    .advanced summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .advanced-body { display: flex; flex-direction: column; gap: var(--space-2); padding-top: var(--space-2); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) { .bub { max-width: 100%; } }
  `],
})
export class PersonaTryItComponent {
  readonly store = inject(PersonaStore);
  private readonly preferences = inject(AuraPreferencesService);

  // Decorator inputs backed by signals (signal `input()` is not visible to the JIT test compiler).
  readonly draftValue = signal<PersonaDraft>({ displayName: '', description: '', behavioralInstructions: '' });
  readonly disabledValue = signal(false);
  readonly disabledMessageValue = signal<string>(TRY_IT_COPY.turnedOff);
  readonly optionalValue = signal(false);
  readonly headingLevelValue = signal<2 | 3>(3);
  readonly contextValue = signal<TryItContext>('detail');

  /** The wording to try (unsaved draft or the current version's fields). */
  @Input({ required: true }) set draft(value: PersonaDraft) { this.draftValue.set(value); }
  /** Blocks trying, e.g. while the personality is turned off. */
  @Input({ transform: booleanAttribute }) set disabled(value: boolean) { this.disabledValue.set(value); }
  /** Shown when `disabled` is on. */
  @Input() set disabledMessage(value: string) { this.disabledMessageValue.set(value || TRY_IT_COPY.turnedOff); }
  /** On /personas/new: "Optional" tag and "before you save" intro. */
  @Input({ transform: booleanAttribute }) set optional(value: boolean) { this.optionalValue.set(value); }
  @Input() set headingLevel(value: 2 | 3) { this.headingLevelValue.set(value); }
  /** 'create' on /personas/new (unsaved draft, Optional tag); 'detail' (default) on /personas/:id. */
  @Input() set context(value: TryItContext) { this.contextValue.set(value === 'create' ? 'create' : 'detail'); }

  readonly copy = TRY_IT_COPY;
  readonly uid = `persona-try-it-${nextTryItId++}`;
  readonly promptId = `${this.uid}-prompt`;
  readonly modelFieldId = `${this.uid}-model`;
  readonly headingId = `${this.uid}-heading`;
  readonly inputErrorId = `${this.uid}-error`;

  readonly prompt = signal('');
  readonly sentPrompt = signal('');
  readonly inputError = signal<string | null>(null);
  readonly failed = signal<string | null>(null);
  private readonly chosenModel = signal('');
  private readonly lastKey = signal<string | null>(null);
  readonly advancedOpen = signal(false);

  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());
  readonly models = computed(() => this.store.models());
  readonly modelsLoading = computed(() => this.store.modelsLoading());
  readonly modelsError = computed(() => this.store.modelsError());
  readonly noModels = computed(() => !this.modelsLoading() && !this.modelsError() && this.models().length === 0);
  readonly modelId = computed(() => {
    const chosen = this.chosenModel();
    const models = this.models();
    return models.some((model) => model.id === chosen) ? chosen : (models[0]?.id ?? '');
  });
  readonly inputBlocked = computed(() => this.disabledValue() || this.noModels());
  readonly tryBlocked = computed(() => this.inputBlocked() || this.loading() || this.modelsLoading() || !!this.modelsError() || !this.modelId());
  readonly isOptional = computed(() => this.optionalValue() || this.contextValue() === 'create');
  readonly intro = computed(() => {
    if (this.contextValue() === 'create') return 'Hear how it talks before you save.';
    const name = this.draftValue().displayName.trim();
    return name ? `Hear how ${name} talks.` : 'Hear how it talks.';
  });
  readonly noModelsCopy = computed(() => (this.contextValue() === 'detail' ? TRY_IT_DETAIL_COPY.noModels : TRY_IT_COPY.noModels));
  readonly modelsFailedCopy = computed(() => (this.contextValue() === 'detail' ? TRY_IT_DETAIL_COPY.modelsFailed : TRY_IT_COPY.modelsFailed));

  readonly loading = computed(() => {
    const key = this.lastKey();
    return key !== null && this.store.previewLoading() && this.store.previewContext() === key;
  });
  readonly result = computed(() => {
    const key = this.lastKey();
    return key === null ? null : this.store.previewResultFor(key);
  });
  /** The sample was written for older wording or another model. */
  readonly stale = computed(() => {
    const key = this.lastKey();
    return !!this.result() && key !== null && key !== this.keyFor(this.sentPrompt());
  });

  constructor() {
    // Open Advanced when the models fail (the retry lives there); never force it closed.
    effect(() => { if (this.modelsError()) this.advancedOpen.set(true); });
  }

  setPrompt(value: string): void {
    this.prompt.set(value);
    if (this.inputError()) this.inputError.set(null);
  }

  chooseModel(value: string): void { this.chosenModel.set(value); }

  onPromptInput(event: Event): void { this.setPrompt((event.target as HTMLInputElement).value); }

  onModelChange(event: Event): void { this.chooseModel((event.target as HTMLSelectElement).value); }

  onAdvancedToggle(event: Event): void {
    const details = event.target as HTMLDetailsElement | null;
    this.advancedOpen.set(!!details?.open);
  }

  onEnter(event: Event): void {
    event.preventDefault();
    void this.run();
  }

  retryModels(): void { void this.store.loadModels(); }

  async run(): Promise<void> {
    if (this.tryBlocked()) return;
    const error = tryItInputError(this.prompt(), this.draftValue());
    this.inputError.set(error);
    if (error) return;
    const prompt = this.prompt().trim();
    const request: PersonaPreviewRequest = { modelId: this.modelId(), prompt, draft: previewDraftFor(this.draftValue()) };
    const key = previewContextFingerprint(request);
    this.failed.set(null);
    this.sentPrompt.set(prompt);
    this.lastKey.set(key);
    await this.store.preview(request, key);
    if (this.lastKey() !== key) return;
    if (this.store.previewResultFor(key)) return;
    const problem = sessionProblemFromStatus(this.store.lastFailureStatus());
    if (problem) { this.failed.set(problem === 'signed-out' ? TRY_IT_COPY.signedOut : TRY_IT_COPY.forbidden); return; }
    // Still our request but no reply: the preview failed. Otherwise someone else cleared it.
    if (this.store.previewContext() === key) this.failed.set(TRY_IT_COPY.failed);
    else this.lastKey.set(null);
  }

  private keyFor(prompt: string): string {
    return previewContextFingerprint({ modelId: this.modelId(), prompt, draft: previewDraftFor(this.draftValue()) });
  }
}
