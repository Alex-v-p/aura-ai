import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, booleanAttribute, signal } from '@angular/core';
import { AuraInputDirective, FieldComponent, SegmentedComponent, SwitchComponent, type AuraSegmentedOption } from '@aura/shared/ui';
import { AgentMemoryPolicyFallbackPickerComponent, type FallbackAssistantOption } from './agent-memory-policy-fallback-picker.component';
import {
  CUSTOM_LEVEL, MAX_MEMORIES_MAX, MAX_MEMORIES_MIN, matchLevelFor, matchLevelValue, matchOptions, roomLevelFor, roomLevelValue, roomOptions,
  type LevelOption, type MemoryPolicyForm, type MemoryPolicyFormErrors,
} from './agent-memory-policy-levels';
import { defaultMemoryPolicySettings } from './memory-models';

const MODES: ReadonlyArray<AuraSegmentedOption> = [{ value: 'off', label: 'Off' }, { value: 'automatic', label: 'Automatic' }];
/** One line per choice under aura-segmented: the board draws two radio cards, but a card variant would duplicate the shared control. */
const MODE_HELP = [
  { value: 'off', label: 'Off', text: "Only uses what's in the chat. New memories still get suggested for you to review." },
  { value: 'automatic', label: 'Automatic', text: 'Brings up saved memories on its own when they clearly help.' },
] as const;

/**
 * The fields of Assistant › What it remembers (ASST-16, ASST-17): Remember things, three read/share
 * switches and "More memory options" with word levels, the fallback picker and "Exact values".
 * The page owns the form state, Save and Cancel; this component only emits patches.
 */
@Component({
  selector: 'aura-agent-memory-policy-form',
  standalone: true,
  imports: [AgentMemoryPolicyFallbackPickerComponent, AuraInputDirective, FieldComponent, SegmentedComponent, SwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="plain" [disabled]="disabled">
      <legend class="sr-only">Memory settings for {{ agentName }}</legend>
      <div class="mode">
        <span class="label" aria-hidden="true">Remember things</span>
        <aura-segmented label="Remember things" name="amp-recall" [options]="modes" [value]="form.recallMode" (valueChange)="setMode($event)" />
        <ul class="mode-help" aria-label="What each choice does">
          @for (mode of modeHelp; track mode.value) {
            <li [class.on]="mode.value === form.recallMode"><b>{{ mode.label }}:</b> {{ mode.text }}</li>
          }
        </ul>
      </div>
      <div class="switches">
        <div class="sw"><div class="txt"><span class="name" id="amp-shared">Read your shared memories</span><p>Things any of your assistants may use.</p></div>
          <aura-switch labelledBy="amp-shared" [checked]="form.sharedUserRead" [disabled]="disabled" (checkedChange)="patch.emit({ sharedUserRead: $event })" /></div>
        <div class="sw"><div class="txt"><span class="name" id="amp-own">Read its own memories</span><p>Only what {{ agentName }} saved.</p></div>
          <aura-switch labelledBy="amp-own" [checked]="form.currentAgentRead" [disabled]="disabled" (checkedChange)="patch.emit({ currentAgentRead: $event })" /></div>
        <div class="sw"><div class="txt"><span class="name" id="amp-promote">Share what it learns</span><p>New memories it saves can be used by all your assistants.</p></div>
          <aura-switch labelledBy="amp-promote" [checked]="form.sharedUserPromotion" [disabled]="disabled" (checkedChange)="patch.emit({ sharedUserPromotion: $event })" /></div>
      </div>
      <details class="details" [open]="advancedOpen()" (toggle)="advancedOpen.set(isOpen($event))">
        <summary>More memory options</summary>
        <div class="db">
          <div class="grid2">
            <aura-field label="How closely a memory must match" for="amp-match" help="Stricter keeps answers focused on the task.">
              <select auraInput id="amp-match" (change)="setMatch('recallThreshold', $event)">
                @for (option of recallOptions(); track option.value) { <option [value]="option.value" [selected]="option.value === recallLevel()">{{ option.label }}</option> }
              </select>
            </aura-field>
            <aura-field label="Match needed for other assistants' memories" for="amp-fallback-match" help="Used for the assistants listed below.">
              <select auraInput id="amp-fallback-match" (change)="setMatch('fallbackThreshold', $event)">
                @for (option of fallbackOptionsList(); track option.value) { <option [value]="option.value" [selected]="option.value === fallbackLevel()">{{ option.label }}</option> }
              </select>
            </aura-field>
          </div>
          <div class="grid2">
            <aura-field label="Most memories per answer" for="amp-max" [help]="errors.maxMemories ? null : rangeText" [error]="errors.maxMemories ?? null">
              <input auraInput id="amp-max" name="maxMemories" type="number" inputmode="numeric" [min]="minMemories" [max]="maxMemories" step="1" [value]="form.maxMemories" (input)="patch.emit({ maxMemories: valueOf($event) })" />
            </aura-field>
            <aura-field label="Room for memories in each answer" for="amp-room" help="Keeps space for your chat and files.">
              <select auraInput id="amp-room" (change)="setRoom($event)">
                @for (option of roomOptionsList(); track option.value) { <option [value]="option.value" [selected]="option.value === roomLevel()">{{ option.label }}</option> }
              </select>
            </aura-field>
          </div>
          <aura-agent-memory-policy-fallback-picker [options]="fallbackAssistants" [names]="fallbackNames" [selected]="form.fallbackAgentIds" [agentName]="agentName"
            [loading]="agentsLoading" [failed]="agentsFailed" [disabled]="disabled" (selectedChange)="patch.emit({ fallbackAgentIds: $event })" (retry)="retryAgents.emit()" />
          <details class="details nested" [open]="exactOpen()" (toggle)="exactOpen.set(isOpen($event))">
            <summary>Exact values</summary>
            <div class="db grid3">
              <aura-field label="Recall threshold" for="amp-exact-recall" [help]="errors.recallThreshold ? null : '0 to 1'" [error]="errors.recallThreshold ?? null">
                <input auraInput class="mono" id="amp-exact-recall" name="automaticThreshold" type="number" min="0" max="1" step="0.01" [value]="form.recallThreshold" (input)="patch.emit({ recallThreshold: valueOf($event) })" />
              </aura-field>
              <aura-field label="Fallback threshold" for="amp-exact-fallback" [help]="errors.fallbackThreshold ? null : '0 to 1'" [error]="errors.fallbackThreshold ?? null">
                <input auraInput class="mono" id="amp-exact-fallback" name="threshold" type="number" min="0" max="1" step="0.01" [value]="form.fallbackThreshold" (input)="patch.emit({ fallbackThreshold: valueOf($event) })" />
              </aura-field>
              <aura-field label="Context budget fraction" for="amp-exact-budget" [help]="errors.budgetFraction ? null : 'Above 0, up to 0.2'" [error]="errors.budgetFraction ?? null">
                <input auraInput class="mono" id="amp-exact-budget" name="budget" type="number" min="0.01" max="0.2" step="0.01" [value]="form.budgetFraction" (input)="patch.emit({ budgetFraction: valueOf($event) })" />
              </aura-field>
            </div>
          </details>
        </div>
      </details>
    </fieldset>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .plain { border: 0; display: flex; flex-direction: column; gap: 20px; margin: 0; min-width: 0; padding: 0; }
    .label { color: var(--text); display: block; font: var(--text-label); margin-bottom: 8px; }
    .mode-help { color: var(--text-muted); display: flex; flex-direction: column; font: var(--text-meta); gap: 2px; list-style: none; margin: 8px 0 0; padding: 0; }
    .mode-help b { font-weight: 600; }
    .mode-help li.on { color: var(--text); }
    .switches { display: flex; flex-direction: column; }
    .sw { align-items: flex-start; border-top: 1px solid var(--border); display: flex; gap: 12px; padding: 12px 0; }
    .sw:first-child { border-top: 0; padding-top: 0; }
    .txt { flex: 1 1 auto; min-width: 0; }
    .name { display: block; font: var(--text-label); }
    .txt p { color: var(--text-muted); font: var(--text-meta); margin: 2px 0 0; }
    .details { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); }
    .details > summary { border-radius: var(--r-md); cursor: pointer; font: var(--text-label); list-style-position: inside; min-height: 24px; padding: 12px 16px; }
    .details > summary:hover { background: var(--surface-subtle); }
    .details[open] > summary { border-bottom: 1px solid var(--border); border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
    .db { display: flex; flex-direction: column; gap: 20px; padding: 16px; }
    .nested { background: var(--surface-subtle); }
    .nested .db { padding: 12px 16px 16px; }
    .grid2, .grid3 { display: grid; gap: 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .grid3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .mono { font-family: var(--font-mono); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) { .grid2, .grid3 { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class AgentMemoryPolicyFormComponent implements OnChanges {
  @Input({ required: true }) form!: MemoryPolicyForm;
  @Input() errors: MemoryPolicyFormErrors = {};
  @Input() agentName = 'this assistant';
  @Input({ transform: booleanAttribute }) disabled = false;
  @Input() fallbackAssistants: ReadonlyArray<FallbackAssistantOption> = [];
  @Input() fallbackNames: Readonly<Record<string, string>> = {};
  @Input({ transform: booleanAttribute }) agentsLoading = false;
  @Input({ transform: booleanAttribute }) agentsFailed = false;
  /** Bump to open the disclosures that hold an error (after a Save attempt). */
  @Input() reveal = 0;
  @Output() readonly patch = new EventEmitter<Partial<MemoryPolicyForm>>();
  @Output() readonly retryAgents = new EventEmitter<void>();

  readonly modes = MODES;
  readonly modeHelp = MODE_HELP;
  readonly minMemories = MAX_MEMORIES_MIN;
  readonly maxMemories = MAX_MEMORIES_MAX;
  readonly rangeText = `Between ${MAX_MEMORIES_MIN} and ${MAX_MEMORIES_MAX}.`;
  readonly advancedOpen = signal(false);
  readonly exactOpen = signal(false);
  private readonly defaults = defaultMemoryPolicySettings();

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['reveal'] || this.reveal === 0) return;
    const errors = this.errors;
    if (errors.maxMemories || errors.recallThreshold || errors.fallbackThreshold || errors.budgetFraction) this.advancedOpen.set(true);
    if (errors.recallThreshold || errors.fallbackThreshold || errors.budgetFraction) this.exactOpen.set(true);
  }

  recallLevel(): string { return matchLevelFor(Number(this.form.recallThreshold)); }
  fallbackLevel(): string { return matchLevelFor(Number(this.form.fallbackThreshold)); }
  roomLevel(): string { return roomLevelFor(Number(this.form.budgetFraction)); }
  recallOptions(): ReadonlyArray<LevelOption> { return matchOptions(this.numberOrNaN(this.form.recallThreshold), this.defaults.automaticRecallThreshold); }
  fallbackOptionsList(): ReadonlyArray<LevelOption> { return matchOptions(this.numberOrNaN(this.form.fallbackThreshold), this.defaults.fallbackRelevanceThreshold); }
  roomOptionsList(): ReadonlyArray<LevelOption> { return roomOptions(this.numberOrNaN(this.form.budgetFraction), this.defaults.contextBudgetFraction); }

  setMode(value: string): void { if (value === 'off' || value === 'automatic') this.patch.emit({ recallMode: value }); }
  setMatch(field: 'recallThreshold' | 'fallbackThreshold', event: Event): void {
    const value = matchLevelValue(this.valueOf(event));
    if (value !== null) this.patch.emit({ [field]: String(value) });
  }
  setRoom(event: Event): void {
    const level = this.valueOf(event);
    const value = level === CUSTOM_LEVEL ? null : roomLevelValue(level);
    if (value !== null) this.patch.emit({ budgetFraction: String(value) });
  }
  valueOf(event: Event): string { return (event.target as HTMLInputElement | HTMLSelectElement).value; }
  isOpen(event: Event): boolean { return (event.target as HTMLDetailsElement).open; }
  private numberOrNaN(text: string): number { return text.trim() === '' ? Number.NaN : Number(text); }
}
