import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, booleanAttribute, computed, inject, signal } from '@angular/core';
import type { MemoryModelInventory } from '@aura/aura-api-client';
import {
  AuraInputDirective, AuraPreferencesService, ButtonComponent, CardComponent, FieldComponent, IconComponent, PillComponent, StatusMessageComponent, type AuraIconName,
} from '@aura/shared/ui';
import {
  MEMORY_INSTALL_COMMANDS, MEMORY_PREFERRED_MODELS, defaultModelId, hasModelsForSetup, modelChoices, modelName, selectableModels,
} from './memory-settings-support';

export interface MemoryModelSelectionChange {
  readonly extractionModelId: string;
  readonly embeddingModelId: string;
}

const PROMISES: ReadonlyArray<{ readonly icon: AuraIconName; readonly title: string; readonly text: string }> = [
  { icon: 'lock', title: 'Stays on this computer', text: 'Aura uses models installed here. Nothing is sent elsewhere.' },
  { icon: 'eye', title: 'You can see all of it', text: 'Every memory shows where it came from. Correct or delete any of it.' },
  { icon: 'shield-check', title: 'You decide on the personal stuff', text: 'Anything personal or unsure waits in To review.' },
];

/** Options › first-time setup (MEM-25): one card, recommended models prefilled, explicit consent. */
@Component({
  selector: 'aura-memory-settings-setup',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, IconComponent, PillComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      @if (!ready()) {
        <section class="setup" aria-labelledby="memory-install-heading">
          <span class="tile" aria-hidden="true"><aura-icon name="download" [size]="20" /></span>
          <div class="body">
            <h2 id="memory-install-heading">Install a model first</h2>
            <p class="lede">Memory needs two local models in Ollama. Install them, then check again.</p>
            <div class="actions">
              <button auraButton variant="primary" type="button" icon="refresh" [busy]="checking" [disabled]="checking" (click)="checkAgain.emit()">Check again</button>
              <a auraButton variant="ghost" iconEnd="external-link" href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">How to install Ollama</a>
            </div>
            <details class="disclosure">
              <summary><aura-icon name="chevron-right" [size]="16" />Show the install commands</summary>
              <pre class="commands"><code>{{ commands }}</code></pre>
            </details>
          </div>
        </section>
      } @else {
        <section class="setup" aria-labelledby="memory-setup-heading">
          <span class="tile" aria-hidden="true"><aura-icon name="sparkles" [size]="20" /></span>
          <form class="body" novalidate (submit)="submit($event)">
            <h2 id="memory-setup-heading">Turn on memory</h2>
            <p class="lede">Aura reads your finished chats and keeps the useful bits, so you don't have to repeat yourself.</p>
            <ul class="promises">
              @for (item of promises; track item.title) {
                <li><aura-icon [name]="item.icon" [size]="18" /><span><b>{{ item.title }}</b> {{ item.text }}</span></li>
              }
            </ul>

            <div class="summary">
              <div class="summary-top">
                <h3>{{ usesRecommended() ? 'Aura will use the recommended models' : 'Aura will use these models' }}</h3>
                <aura-pill tone="success">Both installed</aura-pill>
              </div>
              <p class="meta">{{ extractionName() }} for understanding chats · {{ embeddingName() }} for memory search</p>
            </div>

            <details class="disclosure" [open]="chooserOpen()" (toggle)="chooserOpen.set(isOpen($event))">
              <summary><aura-icon name="chevron-right" [size]="16" />Choose different models</summary>
              <div class="grid">
                <aura-field label="Model for understanding chats" for="memory-setup-extraction">
                  <select auraInput id="memory-setup-extraction" name="extraction" [disabled]="saving" (change)="extractionId.set(value($event))">
                    @for (model of extractionChoices(); track model.id) { <option [value]="model.id" [selected]="model.id === extractionId()">{{ model.label }}</option> }
                  </select>
                </aura-field>
                <aura-field label="Model for memory search" for="memory-setup-embedding">
                  <select auraInput id="memory-setup-embedding" name="embedding" [disabled]="saving" (change)="embeddingId.set(value($event))">
                    @for (model of embeddingChoices(); track model.id) { <option [value]="model.id" [selected]="model.id === embeddingId()">{{ model.label }}</option> }
                  </select>
                </aura-field>
              </div>
            </details>

            <label class="confirm">
              <input type="checkbox" name="confirm" [checked]="confirmed()" [disabled]="saving" (change)="confirmed.set(checked($event))" />
              <span>I understand Aura will read my future finished chats to remember things.</span>
            </label>

            @if (error) {
              <aura-status-message tone="danger" title="Aura couldn't turn on memory" live="assertive">
                {{ error }} Your choices are kept. Try again, or pick another model under 'Choose different models'.
              </aura-status-message>
            }

            <div class="footer">
              <p class="meta" id="memory-setup-help">{{ confirmed() ? 'Aura checks the models before turning memory on. This takes a few seconds.' : "Tick 'I understand' to turn on memory." }}</p>
              <button auraButton variant="primary" type="submit" aria-describedby="memory-setup-help" [busy]="saving" [disabled]="!canSave() || saving">
                {{ saving ? 'Verifying models…' : error ? 'Try again' : 'Save and turn on' }}
              </button>
            </div>
          </form>
        </section>
      }
    </aura-card>
  `,
  styles: [`
    :host { display: block; }
    .setup { align-items: flex-start; display: flex; gap: var(--space-4); }
    .tile { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; flex: 0 0 auto; height: 40px; justify-content: center; width: 40px; }
    .body { display: flex; flex: 1 1 auto; flex-direction: column; gap: var(--space-4); min-width: 0; }
    h2 { font: var(--text-section); margin: 0; }
    h3 { font: var(--text-label); margin: 0; }
    .lede { color: var(--text-muted); margin: calc(var(--space-3) * -1) 0 0; max-width: 64ch; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); }
    .promises { display: grid; gap: var(--space-3); grid-template-columns: repeat(3, minmax(0, 1fr)); list-style: none; margin: 0; padding: 0; }
    .promises li { color: var(--text-muted); display: flex; font: var(--text-meta); gap: var(--space-2); }
    .promises li aura-icon { color: var(--accent-text); flex: 0 0 auto; margin-top: 1px; }
    .promises b { color: var(--text); display: block; font: var(--text-label); }
    .summary { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-3) var(--space-4); }
    .summary-top { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .disclosure summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: inline-flex; font: var(--text-label); gap: 6px; list-style: none; min-height: 32px; }
    .disclosure summary::-webkit-details-marker { display: none; }
    .disclosure[open] summary aura-icon { transform: rotate(90deg); }
    .grid { display: grid; gap: var(--space-3); grid-template-columns: 1fr 1fr; margin-top: var(--space-3); }
    .commands { background: var(--surface-sunken); border-radius: var(--r-sm); font: var(--text-meta); font-family: var(--font-mono); margin: var(--space-2) 0 0; overflow-x: auto; padding: var(--space-3); white-space: pre; }
    .confirm { align-items: flex-start; cursor: pointer; display: flex; gap: var(--space-2); min-height: 24px; }
    .confirm input { accent-color: var(--accent); flex: 0 0 auto; height: 18px; margin: 2px 0 0; width: 18px; }
    .footer { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    @media (max-width: 760px) {
      .setup { flex-direction: column; }
      .promises, .grid { grid-template-columns: 1fr; }
      .footer button { width: 100%; }
    }
    @media (prefers-reduced-motion: no-preference) { .disclosure summary aura-icon { transition: transform .15s ease-out; } }
  `],
})
export class MemorySettingsSetupComponent implements OnChanges {
  /** "Choose different models" stays as the person left it; a failed save only ever opens it. */
  readonly chooserOpen = signal(false);
  private readonly preferences = inject(AuraPreferencesService);

  @Input() inventory: MemoryModelInventory | null = null;
  @Input({ transform: booleanAttribute }) saving = false;
  @Input({ transform: booleanAttribute }) checking = false;
  /** Verify/save failure; the choices stay. */
  @Input() error: string | null = null;
  @Output() readonly save = new EventEmitter<MemoryModelSelectionChange>();
  @Output() readonly checkAgain = new EventEmitter<void>();

  readonly promises = PROMISES;
  readonly commands = MEMORY_INSTALL_COMMANDS.join('\n');
  private readonly inventorySignal = signal<MemoryModelInventory | null>(null);
  readonly extractionId = signal('');
  readonly embeddingId = signal('');
  readonly confirmed = signal(false);

  readonly ready = computed(() => hasModelsForSetup(this.inventorySignal()));
  readonly extractionChoices = computed(() => modelChoices(this.inventorySignal(), 'structured_output', this.preferences.showTechnicalDetails()));
  readonly embeddingChoices = computed(() => modelChoices(this.inventorySignal(), 'embedding', this.preferences.showTechnicalDetails()));
  readonly extractionName = computed(() => modelName(this.inventorySignal(), this.extractionId()));
  readonly embeddingName = computed(() => modelName(this.inventorySignal(), this.embeddingId()));
  readonly usesRecommended = computed(() => this.extractionId() === MEMORY_PREFERRED_MODELS.structured_output && this.embeddingId() === MEMORY_PREFERRED_MODELS.embedding);
  readonly canSave = computed(() => this.confirmed() && !!this.extractionId() && !!this.embeddingId());

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['error'] && this.error) this.chooserOpen.set(true);
    const inventory = this.inventory;
    this.inventorySignal.set(inventory);
    // Prefill the recommended models; keep the person's own pick while it is still installed.
    if (!selectableModels(inventory, 'structured_output').some((model) => model.id === this.extractionId())) this.extractionId.set(defaultModelId(inventory, 'structured_output'));
    if (!selectableModels(inventory, 'embedding').some((model) => model.id === this.embeddingId())) this.embeddingId.set(defaultModelId(inventory, 'embedding'));
  }

  value(event: Event): string { return (event.target as HTMLSelectElement).value; }
  checked(event: Event): boolean { return (event.target as HTMLInputElement).checked; }
  isOpen(event: Event): boolean { return (event.target as HTMLDetailsElement).open; }

  submit(event: Event): void {
    event.preventDefault();
    if (!this.canSave() || this.saving) return;
    this.save.emit({ extractionModelId: this.extractionId(), embeddingModelId: this.embeddingId() });
  }
}
