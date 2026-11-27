import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, booleanAttribute, computed, inject, signal } from '@angular/core';
import type { MemoryModelConfiguration, MemoryModelInventory } from '@aura/aura-api-client';
import { AuraInputDirective, AuraPreferencesService, ButtonComponent, FieldComponent, IconComponent, PillComponent, StatusMessageComponent } from '@aura/shared/ui';
import type { MemoryModelSelectionChange } from './memory-settings-setup.component';
import { installedModelRows, modelChoices, modelName } from './memory-settings-support';

/**
 * Options › Advanced: models (MEM-27). The pickers, the save with a rebuild warning when the
 * search model changes, and the installed local models list.
 */
@Component({
  selector: 'aura-memory-settings-models',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DatePipe, FieldComponent, IconComponent, PillComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="advanced" [open]="sectionOpen()" (toggle)="sectionOpen.set(isOpen($event))">
      <summary><aura-icon name="chevron-right" [size]="16" /><h2>Advanced: models</h2></summary>
      <form class="body" novalidate (submit)="submit($event)">
        <p class="lede">Aura only offers local models it has checked. A new model for understanding chats applies to chats that finish after you save.</p>
        @if (!inventory) {
          <p class="meta">The model list isn't available right now. Your current models stay in use.</p>
        } @else {
          <div class="grid">
            <aura-field label="Model for understanding chats" for="memory-models-extraction">
              <select auraInput id="memory-models-extraction" name="extraction" [disabled]="saving" (change)="extractionId.set(value($event))">
                @if (!extractionKnown()) { <option [value]="extractionId()" selected>{{ extractionId() }} (not installed now)</option> }
                @for (model of extractionChoices(); track model.id) { <option [value]="model.id" [selected]="model.id === extractionId()">{{ model.label }}</option> }
              </select>
            </aura-field>
            <aura-field label="Model for memory search" for="memory-models-embedding">
              <select auraInput id="memory-models-embedding" name="embedding" [disabled]="saving" (change)="embeddingId.set(value($event))">
                @if (!embeddingKnown()) { <option [value]="embeddingId()" selected>{{ embeddingId() }} (not installed now)</option> }
                @for (model of embeddingChoices(); track model.id) { <option [value]="model.id" [selected]="model.id === embeddingId()">{{ model.label }}</option> }
              </select>
            </aura-field>
          </div>
          @if (embeddingChanged()) {
            <aura-status-message tone="warning" title="Changing the search model rebuilds memory search">Search keeps working the old way until it's done.</aura-status-message>
          }
          @if (error) {
            <aura-status-message tone="danger" title="Couldn't save the models" live="assertive">{{ error }} Your previous models are still in use.</aura-status-message>
          }
          <div class="footer">
            @if (configuration; as config) {
              <p class="meta">Current: {{ currentNames() }} · saved {{ config.updatedAt | date: 'd MMM' }}@if (technical()) { · version {{ config.version }}}</p>
            }
            <button auraButton type="submit" [busy]="saving" [disabled]="!canSave() || saving">{{ saving ? 'Saving…' : error ? 'Try again' : 'Save models' }}</button>
          </div>
        }

        <div class="installed">
          <h3>Installed local models</h3>
          @if (rows().length > 0) {
            <ul class="models">
              @for (row of rows(); track row.id) {
                <li>
                  <span class="name">{{ row.name }}@if (technical() && row.name !== row.id) { <span class="meta"> ({{ row.id }})</span>}</span>
                  <span class="meta use">{{ row.use }}@if (technical() && row.reason) { · {{ row.reason }}}</span>
                  <aura-pill [tone]="row.ready ? 'success' : 'neutral'">{{ row.status }}</aura-pill>
                </li>
              }
            </ul>
          } @else if (inventory) {
            <p class="meta">No compatible local models found. Install one in Ollama, then <button type="button" class="link" (click)="checkAgain.emit()">check again</button>.</p>
          }
          @if (inventory) {
            <p class="meta">Checked {{ inventory.observedAt | date: 'd MMM, HH:mm' }}. Only names and sizes are read; no model runs while checking.</p>
          }
        </div>
      </form>
    </details>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .advanced { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); padding: var(--space-4) var(--space-6); }
    .advanced summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; font: var(--text-card-title); gap: 6px; list-style: none; min-height: 32px; }
    .advanced summary::-webkit-details-marker { display: none; }
    .advanced summary h2 { font: inherit; margin: 0; }
    .advanced[open] summary aura-icon { transform: rotate(90deg); }
    .body { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-4); }
    .lede, p { margin: 0; }
    .lede { color: var(--text-muted); max-width: 72ch; }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: 1fr 1fr; }
    .footer { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    .meta { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    h3 { font: var(--text-label); margin: 0 0 var(--space-2); }
    .installed { display: flex; flex-direction: column; gap: var(--space-2); }
    .models { border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; max-height: 320px; overflow-y: auto; padding: 0; }
    .models li { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-4); }
    .models li + li { border-top: 1px solid var(--border); }
    .name { color: var(--text); flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
    .use { flex: 0 1 auto; }
    .link { background: none; border: 0; color: var(--accent-text); cursor: pointer; font: inherit; padding: 0; text-decoration: underline; }
    @media (max-width: 760px) { .advanced { padding: var(--space-4); } .grid { grid-template-columns: 1fr; } }
    @media (prefers-reduced-motion: no-preference) { .advanced summary aura-icon { transition: transform .15s ease-out; } }
  `],
})
export class MemorySettingsModelsComponent implements OnChanges {
  private readonly preferences = inject(AuraPreferencesService);
  readonly technical = this.preferences.showTechnicalDetails;

  @Input() inventory: MemoryModelInventory | null = null;
  @Input() configuration: MemoryModelConfiguration | null = null;
  @Input({ transform: booleanAttribute }) saving = false;
  @Input() error: string | null = null;
  @Output() readonly save = new EventEmitter<MemoryModelSelectionChange>();
  @Output() readonly checkAgain = new EventEmitter<void>();

  private readonly inventorySignal = signal<MemoryModelInventory | null>(null);
  private readonly configurationSignal = signal<MemoryModelConfiguration | null>(null);
  readonly extractionId = signal('');
  readonly embeddingId = signal('');

  readonly extractionChoices = computed(() => modelChoices(this.inventorySignal(), 'structured_output', this.technical()));
  readonly embeddingChoices = computed(() => modelChoices(this.inventorySignal(), 'embedding', this.technical()));
  readonly extractionKnown = computed(() => !this.extractionId() || this.extractionChoices().some((model) => model.id === this.extractionId()));
  readonly embeddingKnown = computed(() => !this.embeddingId() || this.embeddingChoices().some((model) => model.id === this.embeddingId()));
  readonly embeddingChanged = computed(() => { const current = this.configurationSignal()?.embedding.modelId; return !!current && !!this.embeddingId() && this.embeddingId() !== current; });
  /** Open while the person keeps it open; a failed save only ever opens it. */
  readonly sectionOpen = signal(false);
  readonly changed = computed(() => {
    const config = this.configurationSignal();
    return !config || this.extractionId() !== config.extraction.modelId || this.embeddingId() !== config.embedding.modelId;
  });
  readonly canSave = computed(() => !!this.extractionId() && !!this.embeddingId() && this.changed());
  readonly rows = computed(() => installedModelRows(this.inventorySignal()));
  readonly currentNames = computed(() => {
    const config = this.configurationSignal();
    return config ? `${modelName(this.inventorySignal(), config.extraction.modelId)} and ${modelName(this.inventorySignal(), config.embedding.modelId)}` : '';
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['error'] && this.error) this.sectionOpen.set(true);
    this.inventorySignal.set(this.inventory);
    this.configurationSignal.set(this.configuration);
    const configChange = changes['configuration'];
    // Hydrate from the saved configuration on first load and after each save (new version).
    if (configChange && this.configuration && configChange.previousValue?.version !== this.configuration.version) {
      this.extractionId.set(this.configuration.extraction.modelId);
      this.embeddingId.set(this.configuration.embedding.modelId);
    }
  }

  value(event: Event): string { return (event.target as HTMLSelectElement).value; }
  isOpen(event: Event): boolean { return (event.target as HTMLDetailsElement).open; }

  submit(event: Event): void {
    event.preventDefault();
    if (!this.canSave() || this.saving) return;
    this.save.emit({ extractionModelId: this.extractionId(), embeddingModelId: this.embeddingId() });
  }
}
