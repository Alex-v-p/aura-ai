import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, computed, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, FieldComponent, SegmentedComponent, SwitchComponent, type AuraSegmentedOption } from '@aura/shared/ui';
import type { InitialAgentMemoryPolicy } from './agent-models';
import { defaultAgentMemoryPolicy } from './agent-create-form';

type ExactField = 'automaticRecallThreshold' | 'maxMemories' | 'contextBudgetPercent';
type ExactValues = Record<ExactField, string>;

const MODES: ReadonlyArray<AuraSegmentedOption> = [{ value: 'off', label: 'Off' }, { value: 'automatic', label: 'Automatic' }];

function exactValuesFrom(policy: InitialAgentMemoryPolicy | undefined): ExactValues {
  const source = policy ?? defaultAgentMemoryPolicy();
  return {
    automaticRecallThreshold: String(source.automaticRecallThreshold ?? 0.7),
    maxMemories: String(source.maxMemories),
    contextBudgetPercent: String(Math.round(source.contextBudgetFraction * 1000) / 10),
  };
}

/** Inline errors for the exact values; an empty object means every value is accepted. */
export function validateExactMemoryValues(values: ExactValues, recallMode: 'off' | 'automatic' = 'automatic'): Partial<Record<ExactField, string>> {
  const errors: Partial<Record<ExactField, string>> = {};
  const threshold = Number(values.automaticRecallThreshold);
  // The match threshold is hidden (and unused) while recall is Off.
  if (recallMode !== 'off' && (values.automaticRecallThreshold.trim() === '' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1)) errors.automaticRecallThreshold = 'Use a number from 0 to 1.';
  const max = Number(values.maxMemories);
  if (values.maxMemories.trim() === '' || !Number.isInteger(max) || max < 1 || max > 8) errors.maxMemories = 'Use a whole number from 1 to 8.';
  const percent = Number(values.contextBudgetPercent);
  if (values.contextBudgetPercent.trim() === '' || !Number.isFinite(percent) || percent <= 0 || percent > 20) errors.contextBudgetPercent = 'Use a number above 0, up to 20.';
  return errors;
}

/**
 * New assistant › Advanced › What it remembers. Until someone picks Off or Automatic nothing is sent and
 * Aura's standard policy applies; after that the full initial memory policy is sent with the create.
 * Which other assistants it can read from is set on the assistant's What it remembers tab after creation.
 */
@Component({
  selector: 'aura-agent-create-memory',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent, SegmentedComponent, SwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="block" aria-labelledby="agent-create-memory-title">
      <h3 id="agent-create-memory-title">What it remembers</h3>
      <span class="label" aria-hidden="true">Remember things</span>
      <aura-segmented label="Remember things" name="agent-create-recall" [options]="modes" [value]="policy?.recallMode ?? ''" (valueChange)="setMode($event)" />
      <p class="modes-help"><span><b>Off:</b> Only uses what's in the chat.</span> <span><b>Automatic:</b> Brings up saved memories when they clearly help.</span></p>
      <p class="summary" aria-live="polite">{{ summary() }}</p>
      @if (policy; as current) {
        <ul class="rows">
          <li class="row"><div class="txt"><span class="name" id="agent-create-mem-shared">Read your shared memories</span><p>Things any of your assistants may use.</p></div><aura-switch labelledBy="agent-create-mem-shared" [checked]="current.sharedUserRead" [disabled]="disabled" (checkedChange)="patch({ sharedUserRead: $event })" /></li>
          <li class="row"><div class="txt"><span class="name" id="agent-create-mem-own">Read its own memories</span><p>Only what {{ nameOrFallback() }} saved.</p></div><aura-switch labelledBy="agent-create-mem-own" [checked]="current.currentAgentRead" [disabled]="disabled" (checkedChange)="patch({ currentAgentRead: $event })" /></li>
          <li class="row"><div class="txt"><span class="name" id="agent-create-mem-share">Share what it learns</span><p>New memories it saves can be used by all your assistants.</p></div><aura-switch labelledBy="agent-create-mem-share" [checked]="current.sharedUserPromotion" [disabled]="disabled" (checkedChange)="patch({ sharedUserPromotion: $event })" /></li>
        </ul>
        <details class="more" [open]="moreOpen()" #more (toggle)="moreOpen.set(more.open)">
          <summary>More memory options</summary>
          <div class="exact">
            @if (current.recallMode !== 'off') {
              <aura-field label="How closely a memory must match" for="agent-create-mem-threshold" help="From 0 (anything) to 1 (exact matches only)." [error]="errors().automaticRecallThreshold">
                <input auraInput id="agent-create-mem-threshold" type="number" inputmode="decimal" min="0" max="1" step="0.05" [value]="values().automaticRecallThreshold" [disabled]="disabled" #threshold (input)="setExact('automaticRecallThreshold', threshold.value)" />
              </aura-field>
            }
            <aura-field label="Most memories per answer" for="agent-create-mem-max" help="A whole number from 1 to 8." [error]="errors().maxMemories">
              <input auraInput id="agent-create-mem-max" type="number" inputmode="numeric" min="1" max="8" step="1" [value]="values().maxMemories" [disabled]="disabled" #max (input)="setExact('maxMemories', max.value)" />
            </aura-field>
            <aura-field label="Room for memories in each answer (%)" for="agent-create-mem-room" help="Up to 20% of what the model reads." [error]="errors().contextBudgetPercent">
              <input auraInput id="agent-create-mem-room" type="number" inputmode="decimal" min="0.5" max="20" step="0.5" [value]="values().contextBudgetPercent" [disabled]="disabled" #room (input)="setExact('contextBudgetPercent', room.value)" />
            </aura-field>
          </div>
        </details>
        <div class="foot">
          <p class="meta">Which other assistants it can read from is on its "What it remembers" tab after you create it.</p>
          <button auraButton type="button" size="sm" variant="ghost" icon="undo" [disabled]="disabled" (click)="useDefaults()">Use Aura's standard settings</button>
        </div>
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .block { display: flex; flex-direction: column; gap: 8px; }
    h3 { font: var(--text-card-title); margin: 0; }
    .label { font: var(--text-label); }
    .summary, .meta, .modes-help { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .modes-help { display: flex; flex-direction: column; gap: 2px; }
    .modes-help b { color: var(--text); font-weight: 600; }
    .rows { list-style: none; margin: 0; padding: 0; }
    .row { align-items: flex-start; border-top: 1px solid var(--border); display: flex; gap: 12px; padding: 12px 0; }
    .row:first-child { border-top: 0; }
    .txt { flex: 1 1 auto; min-width: 0; }
    .name { display: block; font: var(--text-label); }
    .txt p { color: var(--text-muted); font: var(--text-meta); margin: 2px 0 0; overflow-wrap: anywhere; }
    .more summary { border-radius: var(--r-sm); color: var(--accent-text); cursor: pointer; font: var(--text-label); min-height: 24px; padding: 4px 0; width: fit-content; }
    .more summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .exact { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); padding-top: 12px; }
    .exact input { max-width: 10rem; }
    .foot { align-items: center; display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: space-between; }
    .foot .meta { flex: 1 1 18rem; }
  `],
})
export class AgentCreateMemoryComponent {
  readonly modes = MODES;
  private readonly policySignal = signal<InitialAgentMemoryPolicy | undefined>(undefined);
  private readonly nameSignal = signal('');
  readonly values = signal<ExactValues>(exactValuesFrom(undefined));
  readonly errors = computed(() => { const policy = this.policySignal(); return policy ? validateExactMemoryValues(this.values(), policy.recallMode ?? 'automatic') : {}; });
  /** Synced with the user's own open/close; only forced open when a value has a problem. */
  readonly moreOpen = signal(false);
  readonly nameOrFallback = computed(() => this.nameSignal().trim() || 'this assistant');
  readonly summary = computed(() => {
    const policy = this.policySignal();
    const name = this.nameSignal().trim() || 'It';
    if (!policy) return "Uses Aura's standard memory settings. Pick Off or Automatic to choose yourself.";
    if (policy.recallMode === 'off') return `${name} won't bring up saved memories. New ones can still be suggested for you to review.`;
    return `${name} brings up saved memories when they clearly help.`;
  });

  @Input() set policy(policy: InitialAgentMemoryPolicy | undefined) {
    const previous = this.policySignal();
    this.policySignal.set(policy);
    // Reload the typed values only when the policy is (re)initialised from outside.
    if (!previous || !policy) this.values.set(exactValuesFrom(policy));
  }
  get policy(): InitialAgentMemoryPolicy | undefined { return this.policySignal(); }
  @Input() set assistantName(name: string) { this.nameSignal.set(name ?? ''); }
  @Input({ transform: booleanAttribute }) disabled = false;
  @Output() readonly policyChange = new EventEmitter<InitialAgentMemoryPolicy | undefined>();
  /** False while an exact value is out of range (the form blocks Create). */
  @Output() readonly validChange = new EventEmitter<boolean>();

  setMode(mode: string): void {
    const recallMode = mode === 'off' ? 'off' : 'automatic';
    const errors = validateExactMemoryValues(this.values(), recallMode);
    const valid = Object.keys(errors).length === 0;
    const base = { ...(this.policySignal() ?? defaultAgentMemoryPolicy()), recallMode } as InitialAgentMemoryPolicy;
    this.emit(valid ? this.withExactValues(base, recallMode) : base);
    this.validChange.emit(valid);
    if (!valid) this.moreOpen.set(true);
  }

  patch(change: Partial<InitialAgentMemoryPolicy>): void {
    const current = this.policySignal();
    if (current) this.emit({ ...current, ...change });
  }

  setExact(field: ExactField, raw: string): void {
    this.values.update((values) => ({ ...values, [field]: raw }));
    const current = this.policySignal();
    if (!current) return;
    const recallMode = current.recallMode ?? 'automatic';
    const valid = Object.keys(validateExactMemoryValues(this.values(), recallMode)).length === 0;
    this.validChange.emit(valid);
    if (valid) this.emit(this.withExactValues(current, recallMode));
  }

  /** Called by the form when Create is blocked by an exact value: show the problem. */
  reveal(): void { this.moreOpen.set(true); }

  private withExactValues(policy: InitialAgentMemoryPolicy, recallMode: 'off' | 'automatic'): InitialAgentMemoryPolicy {
    const values = this.values();
    return {
      ...policy,
      ...(recallMode === 'off' ? {} : { automaticRecallThreshold: Number(values.automaticRecallThreshold) }),
      maxMemories: Number(values.maxMemories),
      contextBudgetFraction: Number(values.contextBudgetPercent) / 100,
    };
  }

  useDefaults(): void {
    this.values.set(exactValuesFrom(undefined));
    this.validChange.emit(true);
    this.policySignal.set(undefined);
    this.policyChange.emit(undefined);
  }

  private emit(policy: InitialAgentMemoryPolicy): void {
    this.policySignal.set(policy);
    this.policyChange.emit(policy);
  }
}
