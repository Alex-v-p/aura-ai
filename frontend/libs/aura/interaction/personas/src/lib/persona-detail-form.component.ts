import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AuraInputDirective, AuraPreferencesService, AuraToastService, ButtonComponent, CardComponent, FieldComponent,
  PillComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import type { PersonaDraft, PersonaProfile, PersonaStatus } from './persona-models';
import { PersonaStore } from './persona-store';
import { draftOf, personaSessionProblem, sameDraft, saveImpactNote, savedMessage, trimDraft, currentRevision } from './persona-list-support';
import { PersonaDetailStatusComponent } from './persona-detail-status.component';
import { PersonaDetailActionTracker } from './persona-detail-action';
import { PersonaDetailUsedByComponent } from './persona-detail-used-by.component';
import { PersonaTryItComponent } from './persona-try-it.component';
import { PersonaVersionsComponent } from './persona-versions.component';

const HEADER_NAMES = 2;
const BLANK: PersonaDraft = { displayName: '', description: '', behavioralInstructions: '' };

/**
 * Right pane of /personas/:id: edit name, description and "How it talks", Save as a new
 * version (toast names the assistants it updates), turn it off or on with a confirm panel and
 * Undo, Try it, History and Used by. Save errors stay inline and keep the input; a version
 * conflict offers "Load latest, keep my edits".
 */
@Component({
  selector: 'aura-persona-detail-form',
  standalone: true,
  imports: [
    RouterLink, AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, PillComponent, StatusMessageComponent,
    PersonaDetailStatusComponent, PersonaDetailUsedByComponent, PersonaTryItComponent, PersonaVersionsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      <form novalidate aria-labelledby="persona-detail-heading" (submit)="save($event)">
        <div class="head">
          <div class="head-copy">
            <h2 id="persona-detail-heading" [attr.title]="persona.displayName">{{ persona.displayName }}</h2>
            <p class="sub">
              @if (persona.assignedAgents.length) {
                Used by
                @for (agent of usedByShown(); track agent.agentProfileId; let i = $index) {
                  <a [routerLink]="['/agents', agent.agentProfileId]">{{ agent.displayName }}</a>{{ separator(i) }}
                }
              } @else {
                No assistants use it
              }
            </p>
            @if (prefs.showTechnicalDetails()) { <p class="tech">{{ versionLabel() }} · {{ persona.id }}</p> }
          </div>
          <div class="head-status">
            <aura-pill [tone]="persona.status === 'active' ? 'success' : 'neutral'">{{ persona.status === 'active' ? 'Turned on' : 'Turned off' }}</aura-pill>
            @if (!readOnly && persona.status === 'active') {
              <button auraButton variant="ghost" size="sm" type="button" data-status-trigger aria-controls="persona-status-panel"
                [attr.aria-expanded]="statusPanel() === 'disabled'" [disabled]="statusBusy()" (click)="openStatus('disabled', $event)">Turn off</button>
            }
          </div>
        </div>

        @if (statusPanel(); as next) {
          <aura-persona-detail-status id="persona-status-panel" [persona]="persona" [nextStatus]="next" [busy]="statusBusy()"
            [error]="statusFailed()" [conflict]="statusConflict()" (confirmed)="confirmStatus()" (cancelled)="cancelStatus()" />
        }
        @if (persona.status === 'disabled') {
          <aura-status-message tone="warning" title="Turned off">
            <p class="banner-copy">{{ offBannerText }}</p>
            @if (!readOnly) {
              <div class="banner-actions">
                <button auraButton size="sm" type="button" data-status-trigger aria-controls="persona-status-panel"
                  [attr.aria-expanded]="statusPanel() === 'active'" [disabled]="statusBusy()" (click)="openStatus('active', $event)">Turn on</button>
              </div>
            }
          </aura-status-message>
        }
        @if (readOnly) { <p class="readonly-note">Only the owner can change personalities.</p> }

        <aura-field label="Name" for="persona-name" [error]="errors().name">
          <input auraInput id="persona-name" name="displayName" autocomplete="off" [readOnly]="readOnly || saving()"
            [value]="draft().displayName" (input)="update('displayName', $event)" />
        </aura-field>
        <aura-field label="Description" for="persona-description" [error]="errors().description">
          <input auraInput id="persona-description" name="description" autocomplete="off" [readOnly]="readOnly || saving()"
            [value]="draft().description" (input)="update('description', $event)" />
        </aura-field>
        <aura-field label="How it talks" for="persona-how" [help]="howHelp" [error]="errors().how">
          <textarea auraInput class="how" id="persona-how" name="behavioralInstructions" rows="6" [readOnly]="readOnly || saving()"
            [value]="draft().behavioralInstructions" (input)="update('behavioralInstructions', $event)"></textarea>
        </aura-field>

        <div id="preview"><aura-persona-try-it [draft]="draft()" [disabled]="persona.status === 'disabled'" /></div>
        <div id="versions" class="versions"><aura-persona-versions [persona]="persona" /></div>
        <aura-persona-detail-used-by [agents]="persona.assignedAgents" [total]="persona.assignedAgentCount"
          [truncated]="persona.assignedAgentsTruncated" [loading]="usedByLoading" [failed]="usedByFailed" (retry)="retryUsedBy.emit()" />

        @if (conflict()) {
          <aura-status-message tone="warning" live="assertive" [title]="persona.displayName + ' was changed somewhere else'">
            <p class="banner-copy">Your edits are still in the box. Load the latest version, then save again.</p>
            <div class="banner-actions">
              <button auraButton size="sm" type="button" [busy]="loadingLatest()" (click)="loadLatest()">Load latest, keep my edits</button>
            </div>
          </aura-status-message>
        }
        @if (saveFailed()) {
          <aura-status-message tone="danger" live="assertive"><p class="banner-copy">Couldn't save. Your changes are kept.</p></aura-status-message>
        }
        @if (!readOnly) {
          <div class="foot">
            <p class="foot-note">{{ impactNote() }}</p>
            <div class="foot-actions">
              <button auraButton variant="ghost" type="button" [disabled]="!dirty() || saving()" (click)="cancel()">Cancel</button>
              <button auraButton variant="primary" type="submit" [busy]="saving()" [disabled]="saving() || !dirty()">{{ saveLabel() }}</button>
            </div>
          </div>
        }
      </form>
    </aura-card>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    form { display: flex; flex-direction: column; gap: 18px; }
    .head { align-items: flex-start; display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; }
    .head-copy { flex: 1 1 16rem; min-width: 0; }
    h2 { font: var(--text-section); margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sub, .tech, .readonly-note { color: var(--text-muted); font: var(--text-meta); margin: 2px 0 0; overflow-wrap: anywhere; }
    .tech { font-family: var(--font-mono); }
    .head-status { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .banner-actions { margin-top: 8px; }
    .banner-copy { margin: 0; }
    textarea.how { max-height: 320px; min-height: 120px; overflow-y: auto; resize: vertical; }
    .foot { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; padding-top: 16px; }
    .foot-note { color: var(--text-muted); font: var(--text-meta); margin: 0; flex: 1 1 16rem; min-width: 0; }
    .foot-actions { display: flex; gap: 8px; margin-left: auto; }
    .save-error { display: flex; flex-direction: column; gap: 8px; }
    @media (max-width: 760px) {
      .foot { background: var(--surface); border-radius: 0 0 var(--r-md) var(--r-md); bottom: 0; box-shadow: var(--shadow-sm); margin: 0 -20px -20px; padding: 12px 20px; position: sticky; z-index: 1; }
      .foot-note { display: none; }
      .foot-actions { justify-content: flex-end; width: 100%; }
    }
  `],
})
export class PersonaDetailFormComponent {
  private readonly toast = inject(AuraToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly store = inject(PersonaStore);
  readonly prefs = inject(AuraPreferencesService);
  private readonly actions = inject(PersonaDetailActionTracker);

  constructor() {
    // Try it lives inside this form: a preview that starts here is the action a 403 should name.
    effect(() => { if (this.store.previewLoading()) untracked(() => this.actions.start('try-it')); });
  }

  private readonly personaSignal = signal<PersonaProfile | null>(null);
  @Input({ required: true }) set persona(value: PersonaProfile) { this.sync(value); }
  get persona(): PersonaProfile { return this.personaSignal() as PersonaProfile; }
  /** No owner/role concept exists yet (backend-assumptions): pages pass false until it does. */
  @Input() readOnly = false;
  @Input() usedByLoading = false;
  @Input() usedByFailed = false;
  @Output() readonly retryUsedBy = new EventEmitter<void>();

  readonly draft = signal<PersonaDraft>(BLANK);
  private readonly base = computed(() => { const persona = this.personaSignal(); return persona ? draftOf(persona) : BLANK; });
  readonly dirty = computed(() => !sameDraft(this.draft(), this.base()));
  readonly submitted = signal(false);
  readonly saving = signal(false);
  readonly saveFailed = signal(false);
  readonly conflict = signal(false);
  readonly loadingLatest = signal(false);
  readonly statusPanel = signal<PersonaStatus | null>(null);
  readonly statusBusy = signal(false);
  readonly statusFailed = signal(false);
  readonly statusConflict = signal(false);
  private opener: HTMLElement | null = null;

  readonly errors = computed(() => {
    if (!this.submitted()) return { name: '', description: '', how: '' };
    const draft = this.draft();
    return {
      name: draft.displayName.trim() ? '' : 'Add a name.',
      description: draft.description.trim() ? '' : 'Add a short description.',
      how: draft.behavioralInstructions.trim() ? '' : 'Say how it should talk.',
    };
  });
  readonly impactNote = computed(() => { const persona = this.personaSignal(); return persona ? saveImpactNote(persona) : ''; });
  readonly versionLabel = computed(() => { const persona = this.personaSignal(); const revision = persona ? currentRevision(persona) : undefined; return revision ? `Version ${revision.revision}` : ''; });

  readonly usedByShown = computed(() => this.personaSignal()?.assignedAgents.slice(0, HEADER_NAMES) ?? []);
  readonly saveLabel = computed(() => this.saving() ? 'Saving…' : (this.saveFailed() ? 'Try again' : 'Save'));

  get howHelp(): string { return this.readOnly ? '' : "Write it like you'd brief a person. Tone, length, what to avoid."; }
  get offBannerText(): string {
    const base = "New assistants can't pick it; assistants already using it keep it.";
    return this.readOnly ? `${base} Ask the owner to turn it back on.` : base;
  }

  /** Joins the header's "Used by" links: "A and B", "A, B and 3 more". */
  separator(index: number): string {
    const shown = this.usedByShown().length;
    const rest = Math.max(0, this.persona.assignedAgentCount - shown);
    if (index === shown - 1) return rest > 0 ? ` and ${rest} more` : '';
    if (index === shown - 2 && rest === 0) return ' and ';
    return ', ';
  }

  update(field: keyof PersonaDraft, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.draft.update((draft) => ({ ...draft, [field]: value }));
    this.saveFailed.set(false);
  }

  cancel(): void {
    this.draft.set(this.base());
    this.submitted.set(false);
    this.saveFailed.set(false);
    this.conflict.set(false);
  }

  async save(event?: Event): Promise<void> {
    event?.preventDefault();
    if (this.readOnly || this.saving()) return;
    this.submitted.set(true);
    const errors = this.errors();
    if (errors.name || errors.description || errors.how) { this.focusFirstInvalid(errors); return; }
    const persona = this.persona;
    const sent = this.draft();
    this.actions.start('save');
    this.saving.set(true);
    this.saveFailed.set(false);
    this.conflict.set(false);
    const saved = await this.store.revise(persona.id, trimDraft(sent));
    this.saving.set(false);
    if (saved) {
      const updated = this.store.find(persona.id) ?? persona;
      // The fields are read-only while saving; still, never overwrite text that differs from what was sent.
      this.sync(updated, sameDraft(this.draft(), sent));
      this.toast.show({ message: savedMessage(updated), tone: 'success' });
      return;
    }
    if (personaSessionProblem(this.store)) return;
    if (this.store.lastFailureStatus() === 409) this.conflict.set(true);
    else this.saveFailed.set(true);
  }

  async loadLatest(): Promise<void> {
    const id = this.persona.id;
    this.loadingLatest.set(true);
    await this.store.loadDetail(id);
    this.loadingLatest.set(false);
    if (!this.store.detailError()) this.conflict.set(false);
  }

  openStatus(next: PersonaStatus, event: Event): void {
    if (this.readOnly || this.store.statusUpdating()) return;
    this.opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.statusFailed.set(false);
    this.statusPanel.set(next);
  }

  cancelStatus(): void {
    if (this.statusBusy()) return;
    this.statusPanel.set(null);
    this.statusFailed.set(false);
    this.statusConflict.set(false);
    const opener = this.opener;
    setTimeout(() => opener?.focus());
  }

  async confirmStatus(): Promise<void> {
    const next = this.statusPanel();
    if (!next || this.statusBusy()) return;
    const { id, displayName } = this.persona;
    const previous: PersonaStatus = next === 'disabled' ? 'active' : 'disabled';
    this.actions.start(next === 'disabled' ? 'turn-off' : 'turn-on');
    this.statusBusy.set(true);
    this.statusFailed.set(false);
    this.statusConflict.set(false);
    const changed = await this.store.setStatus(id, next);
    if (!changed) {
      if (personaSessionProblem(this.store)) { this.statusBusy.set(false); return; }
      if (this.store.lastFailureStatus() === 409) {
        // Changed somewhere else: load the latest version so Try again sends the current version.
        await this.store.loadDetail(id);
        this.statusBusy.set(false);
        if (this.store.find(id)?.status === next) { this.statusPanel.set(null); return; }
        this.statusConflict.set(true);
      } else {
        this.statusBusy.set(false);
      }
      this.statusFailed.set(true);
      return;
    }
    this.statusBusy.set(false);
    this.statusPanel.set(null);
    this.toast.undo(next === 'disabled' ? `Turned off ${displayName}.` : `Turned on ${displayName}.`, () => void this.undoStatus(id, previous, displayName));
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('[data-status-trigger]')?.focus());
  }

  private async undoStatus(id: string, status: PersonaStatus, name: string): Promise<void> {
    this.actions.start(status === 'disabled' ? 'turn-off' : 'turn-on');
    let changed = await this.store.setStatus(id, status);
    if (!changed && this.store.lastFailureStatus() === 409) {
      // Changed somewhere else since: reload, then undo once more against the latest version.
      await this.store.loadDetail(id);
      changed = this.store.find(id)?.status === status || await this.store.setStatus(id, status);
    }
    if (changed) { this.toast.show({ message: status === 'active' ? `${name} is turned on again.` : `${name} is turned off again.` }); return; }
    if (!personaSessionProblem(this.store)) this.toast.show({ message: "Couldn't undo. Open the personality and try again.", tone: 'danger' });
  }

  private focusFirstInvalid(errors: { name: string; description: string; how: string }): void {
    const id = errors.name ? 'persona-name' : errors.description ? 'persona-description' : 'persona-how';
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(`#${id}`)?.focus());
  }

  /** New persona → reset everything. Same persona, new version → take it unless the user has unsaved edits. */
  private sync(value: PersonaProfile, force = false): void {
    const previous = this.personaSignal();
    const wasDirty = previous ? this.dirty() : false;
    this.personaSignal.set(value);
    if (!previous || previous.id !== value.id) {
      this.draft.set(draftOf(value));
      this.submitted.set(false);
      this.saveFailed.set(false);
      this.conflict.set(false);
      this.statusPanel.set(null);
      this.statusFailed.set(false);
      return;
    }
    if (force || (!wasDirty && previous.version !== value.version)) {
      this.draft.set(draftOf(value));
      this.submitted.set(false);
    }
  }
}
