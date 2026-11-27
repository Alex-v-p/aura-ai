import { ChangeDetectionStrategy, Component, ElementRef, Injector, Input, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router, RouterLink } from '@angular/router';
import { filter } from 'rxjs';
import { AuraInputDirective, AuraToastService, ButtonComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import type { AgentProfile } from './agent-models';
import { AgentStore } from './agent-store';
import { AssistantPersonalityPickerComponent } from './assistant-personality-picker.component';
import { type BasicsDraft, type BasicsErrors, draftFromAgent, sameDraft, storeDraft, takeStoredDraft, validateDraft } from './agent-detail-state';

export const SAVE_FAILED_MESSAGE = "Couldn't save. Your changes are kept.";

/**
 * Basics section of the assistant page (ASST-09): name, what it's for, personality and
 * instructions. Save makes a new version (the old one stays under History); Cancel reverts.
 * A version conflict keeps the edits and offers to load the latest version under them.
 */
@Component({
  selector: 'aura-agent-detail-basics',
  standalone: true,
  imports: [AssistantPersonalityPickerComponent, AuraInputDirective, ButtonComponent, FieldComponent, RouterLink, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid">
      <form class="card basics" novalidate aria-labelledby="agent-basics-heading" (submit)="$event.preventDefault(); save()">
        <h2 id="agent-basics-heading">Basics</h2>
        @if (conflict()) {
          <aura-status-message tone="warning" [title]="name() + ' was changed somewhere else'">
            <p class="banner-text">Your edits are still in the boxes. Load the latest version to see what changed, then save again.</p>
            <div class="banner-actions">
              <button auraButton size="sm" type="button" [busy]="loadingLatest()" (click)="loadLatest()">Load latest, keep my edits</button>
              <a class="link" [routerLink]="['/agents', id()]" fragment="versions">Compare in History</a>
            </div>
          </aura-status-message>
        }
        <aura-field label="Name" for="agent-basics-name" [error]="errors().displayName">
          <input auraInput #nameInput id="agent-basics-name" name="displayName" autocomplete="off" [value]="draft().displayName" (input)="update('displayName', nameInput.value)" />
        </aura-field>
        <aura-field label="What it's for" for="agent-basics-purpose" help="One sentence. Shown on its card and in the assistant picker." [error]="errors().purpose">
          <input auraInput #purposeInput id="agent-basics-purpose" name="purpose" autocomplete="off" [value]="draft().purpose" (input)="update('purpose', purposeInput.value)" />
        </aura-field>
        <aura-assistant-personality-picker label="Personality" [value]="draft().personaRevisionId" [returnTo]="'/agents/' + id()"
          [error]="errors().personaRevisionId ?? ''" (valueChange)="update('personaRevisionId', $event)" />
        <aura-field label="Instructions" for="agent-basics-instructions" help="Tell it how to do its job, in your own words." [error]="errors().behavioralInstructions">
          <textarea auraInput #instructionsInput class="instructions" id="agent-basics-instructions" name="instructions" rows="6" [value]="draft().behavioralInstructions"
            (input)="update('behavioralInstructions', instructionsInput.value)"></textarea>
        </aura-field>
        <div class="foot">
          <div class="foot-note">
            @if (saveError()) { <p class="error" role="alert">{{ saveError() }}</p> }
            @else { <p class="note">{{ dirty() ? 'Saving keeps the old version under History.' : 'No changes yet.' }}</p> }
          </div>
          <div class="foot-actions">
            <button auraButton variant="ghost" type="button" [disabled]="!dirty() || saving()" (click)="cancel()">Cancel</button>
            <button auraButton variant="primary" type="submit" [busy]="saving()" [disabled]="(!dirty() && !saveError()) || saving()">{{ saving() ? 'Saving…' : saveError() ? 'Try again' : 'Save' }}</button>
          </div>
        </div>
      </form>
      <aside class="aside" aria-label="More about this assistant">
        <section class="side-card" aria-labelledby="agent-basics-tools-heading">
          <div class="side-head"><h2 id="agent-basics-tools-heading">What it can use</h2><a class="link" [routerLink]="['/agents', id(), 'tools']">Open tab</a></div>
          <p>Choose what it may look at to answer, like your memory or your files. It can only read, never change or send.</p>
        </section>
        <section class="side-card" aria-labelledby="agent-basics-memory-heading">
          <div class="side-head"><h2 id="agent-basics-memory-heading">What it remembers</h2><a class="link" [routerLink]="['/agents', id(), 'memory']">Open tab</a></div>
          <p>Choose whether it brings up saved memories on its own, and which ones it may read.</p>
        </section>
        <section class="side-card" aria-labelledby="agent-basics-used-heading">
          <h2 id="agent-basics-used-heading">Used in</h2>
          <p>Not tracked yet. Aura can't show which workflows use this assistant.</p>
        </section>
      </aside>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .grid { align-items: start; display: grid; gap: var(--space-6); grid-template-columns: minmax(0, 1fr) 320px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; padding: var(--space-6); }
    h2 { font: var(--text-section); margin: 0; }
    .instructions { max-height: 22rem; min-height: 8rem; overflow: auto; resize: vertical; }
    .banner-text { margin: 0 0 var(--space-2); }
    .banner-actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); }
    .link { color: var(--accent-text); font: var(--text-meta); font-weight: 600; }
    .link:hover { color: var(--accent-hover); }
    .banner-actions .link { color: inherit; text-decoration: underline; }
    .foot { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; padding-top: var(--space-4); }
    .foot-note p { font: var(--text-meta); margin: 0; }
    .note { color: var(--text-muted); }
    .error { color: var(--danger-text); font-weight: 600; }
    .foot-actions { display: flex; gap: var(--space-2); margin-left: auto; }
    .aside { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .side-card { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); }
    .side-head { align-items: baseline; display: flex; gap: var(--space-3); justify-content: space-between; }
    .side-card h2 { font: var(--text-card-title); }
    .side-card p { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    @media (max-width: 760px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .card { padding: var(--space-4); }
      .foot { background: var(--surface); border-radius: 0 0 var(--r-md) var(--r-md); bottom: 0; box-shadow: var(--shadow-md); margin: 0 calc(-1 * var(--space-4)) calc(-1 * var(--space-4)); padding: var(--space-3) var(--space-4); position: sticky; z-index: 1; }
      .foot-note:not(:has(.error)) { display: none; }
      .foot-actions { flex: 1 1 auto; justify-content: flex-end; }
    }
  `],
})
export class AgentDetailBasicsComponent {
  private readonly store = inject(AgentStore);
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** Decorator input (not `input()`) so JIT specs bind it too. */
  @Input() set agent(value: AgentProfile | null) { this.current.set(value); }
  readonly current = signal<AgentProfile | null>(null);
  /** Personality picked on New personality (round trip); applied once on top of any kept edits. */
  @Input() set pickedPersonality(value: string | null) { this.picked.set(value || null); }
  private readonly picked = signal<string | null>(null);
  private pickApplied = false;
  private restored = false;
  readonly id = computed(() => this.current()?.id ?? '');
  readonly name = computed(() => this.current()?.displayName ?? '');

  readonly baseline = signal<BasicsDraft | null>(null);
  readonly draft = signal<BasicsDraft>({ displayName: '', purpose: '', behavioralInstructions: '', personaRevisionId: '' });
  readonly errors = signal<BasicsErrors>({});
  readonly saving = signal(false);
  readonly saveError = signal<string | null>(null);
  readonly conflict = signal(false);
  readonly loadingLatest = signal(false);
  readonly dirty = computed(() => { const base = this.baseline(); return base !== null && !sameDraft(base, this.draft()); });
  /** The version the edits started from; a different current version means someone saved elsewhere. */
  private baseRevisionId = '';
  /** The assistant the draft belongs to. */
  private agentId = '';

  constructor() {
    this.router.events.pipe(filter((event): event is NavigationStart => event instanceof NavigationStart), takeUntilDestroyed())
      .subscribe((event) => this.keepDraftForRoundTrip(event.url));
    effect(() => {
      const agent = this.current();
      const picked = this.picked();
      if (!agent) return;
      untracked(() => {
        // Another assistant (/agents/A -> /agents/B reuses this component): start over for it.
        // A's unsaved edits stay in this tab's storage for A; nothing of A carries into B.
        const switched = agent.id !== this.agentId;
        if (switched) {
          this.agentId = agent.id;
          this.restored = false;
          this.pickApplied = false;
          this.conflict.set(false);
          this.loadingLatest.set(false);
        }
        // Edits kept when the user followed New personality come back only on that round trip.
        const kept = this.restored || !picked ? null : takeStoredDraft(agent.id, agent.currentRevisionId);
        this.restored = true;
        if (switched || !this.baseline() || !this.dirty()) this.reset(agent);
        if (kept) { this.draft.set(kept); storeDraft(agent.id, agent.currentRevisionId, kept); }
        if (picked && !this.pickApplied) { this.pickApplied = true; this.update('personaRevisionId', picked); }
      });
    });
  }

  update(field: keyof BasicsDraft, value: string): void {
    this.draft.update((draft) => ({ ...draft, [field]: value }));
    if (this.errors()[field]) this.errors.update((errors) => ({ ...errors, [field]: undefined }));
  }

  /** Keep unsaved edits only when the user leaves for New personality (it comes back with ?personality=). */
  private keepDraftForRoundTrip(url: string): void {
    if (!url.startsWith('/personas/new') || !this.dirty() || !this.agentId) return;
    storeDraft(this.agentId, this.baseRevisionId, this.draft());
  }


  cancel(): void {
    const agent = this.current();
    if (agent) this.reset(agent);
    this.conflict.set(false);
  }

  async save(): Promise<void> {
    if (this.saving()) return;
    const draft = this.draft();
    const errors = validateDraft(draft);
    this.errors.set(errors);
    if (Object.values(errors).some(Boolean)) { this.focusFirstError(); return; }
    const agent = this.current();
    if (!agent) return;
    if (agent.currentRevisionId !== this.baseRevisionId) { this.conflict.set(true); return; }
    this.saving.set(true);
    this.saveError.set(null);
    const epoch = this.store.resetEpoch();
    const saved = await this.store.revise(agent.id, {
      displayName: draft.displayName.trim(), purpose: draft.purpose.trim(),
      behavioralInstructions: draft.behavioralInstructions, personaRevisionId: draft.personaRevisionId,
    });
    this.saving.set(false);
    if (this.store.resetEpoch() !== epoch) return; // session ended; the page shows it
    if (this.agentId !== agent.id) return; // moved to another assistant meanwhile; its form is not touched
    if (saved) {
      const updated = this.store.find(agent.id);
      if (updated) this.reset(updated);
      this.conflict.set(false);
      this.toast.show({
        message: 'Saved. The old version is in History.', tone: 'success', actionLabel: 'View History',
        action: () => void this.router.navigate(['/agents', agent.id], { fragment: 'versions' }),
      });
      return;
    }
    // 409: the version we edited is no longer the latest (saved somewhere else).
    this.conflict.set(this.store.lastFailureStatus() === 409);
    if (!this.conflict()) this.saveError.set(SAVE_FAILED_MESSAGE);
  }

  /** Reload the assistant under the user's edits: the draft stays, the next Save uses the latest version. */
  async loadLatest(): Promise<void> {
    const id = this.id();
    if (this.loadingLatest() || !id) return;
    this.loadingLatest.set(true);
    await this.store.loadDetail(id);
    this.loadingLatest.set(false);
    if (this.agentId !== id) return;
    if (this.store.detailError()) { this.saveError.set("Couldn't load the latest version. Your changes are kept."); return; }
    const latest = this.store.find(id);
    if (!latest) return;
    this.baseline.set(draftFromAgent(latest));
    this.baseRevisionId = latest.currentRevisionId;
    this.conflict.set(false);
    this.saveError.set(null);
  }

  private reset(agent: AgentProfile): void {
    const draft = draftFromAgent(agent);
    this.baseline.set(draft);
    this.draft.set(draft);
    this.baseRevisionId = agent.currentRevisionId;
    this.errors.set({});
    this.saveError.set(null);
    storeDraft(agent.id, agent.currentRevisionId, null);
  }

  private focusFirstError(): void {
    const selectors: ReadonlyArray<[keyof BasicsDraft, string]> = [
      ['displayName', '#agent-basics-name'],
      ['purpose', '#agent-basics-purpose'],
      ['personaRevisionId', 'aura-assistant-personality-picker button'],
      ['behavioralInstructions', '#agent-basics-instructions'],
    ];
    const first = selectors.find(([field]) => this.errors()[field]);
    if (!first) return;
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(first[1])?.focus(), { injector: this.injector });
  }
}
