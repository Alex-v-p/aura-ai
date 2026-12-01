import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AuraInputDirective, AuraPreferencesService, AuraToastService, ButtonComponent, DialogComponent, FieldComponent, IconComponent,
  NoPermissionComponent, PageComponent, PageHeaderComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE } from './assistants-hub';
import type { PersonaDraft } from './persona-models';
import { PersonaStore } from './persona-store';
import { personaSessionProblem, personaSignInUrl, sessionProblemFromStatus, type PersonaSessionProblem } from './persona-list-support';
import { PersonaTryItComponent } from './persona-try-it.component';
import { returnToLabel, returnUrlWithPick, safeReturnTo } from './persona-create-return';
import type { PersonaCreateLeaveCheck } from './persona-create-guard';
import { PERSONA_CREATE_COPY, PERSONA_CREATE_LIMITS, personaCreateErrors, personaDiscardCopy, type PersonaCreateErrors, type PersonaCreateField } from './persona-create-form';

export { personaCreateCanDeactivate } from './persona-create-guard';

const FIELD_IDS: Record<PersonaCreateField, string> = {
  displayName: 'persona-create-name',
  description: 'persona-create-description',
  behavioralInstructions: 'persona-create-how',
};

/**
 * New personality (/personas/new, PERS-02/03/04): one-page form with an optional Try it box.
 * Save opens the new personality, or goes back to `?returnTo=/agents/…` with it picked.
 */
@Component({
  selector: 'aura-persona-create-page',
  standalone: true,
  imports: [
    AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, IconComponent, NoPermissionComponent, PageComponent,
    PageHeaderComponent, PersonaTryItComponent, RouterLink, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="hubTabs" tabsLabel="Assistants" activeTab="personas" />
      <a class="crumb" [routerLink]="exitUrl()"><aura-icon name="chevron-left" [size]="16" />{{ returnTo ? backLabel() : 'Personalities' }}</a>
      <div class="intro">
        <h2 class="title">New personality</h2>
        <p class="lede">How an assistant talks. Any assistant can use it.</p>
      </div>

      <div class="column">
        @if (authFailure() === 'signed-out') {
          <aura-status-message tone="warning" title="Your session ended" live="assertive" data-create-signed-out>
            <span class="banner-row"><span>Sign in again to create a personality. Nothing was saved.</span><a auraButton variant="primary" size="sm" [href]="signInHref()">Sign in again</a></span>
          </aura-status-message>
        } @else if (authFailure() === 'forbidden') {
          <aura-no-permission action="create personalities" message="You can still pick existing ones in chats." [headingLevel]="3">
            <a auraButton size="sm" routerLink="/personas">Back to Personalities</a>
          </aura-no-permission>
        } @else {
          @if (returnTo) {
            <aura-status-message tone="info" [title]="'You came from ' + backLabel()" live="off" data-create-return>
              After saving, you'll go back to {{ backLabel() }} with this personality picked.
            </aura-status-message>
          }
          @if (saveFailed()) {
            <aura-status-message tone="danger" title="Couldn't save" live="assertive" data-create-error>
              <span class="banner-row"><span>Everything you typed is kept.@if (showTechnical() && store.notice()) { <span class="detail">{{ store.notice() }}</span> }</span><button auraButton type="button" size="sm" icon="refresh" [busy]="saving()" (click)="save()">Try again</button></span>
            </aura-status-message>
          }

          <form class="aura-card form" novalidate aria-labelledby="persona-create-form-title" (submit)="onSubmit($event)">
            <h3 id="persona-create-form-title" class="sr-only">New personality details</h3>
            <aura-field label="Name" [for]="ids.displayName" [error]="errors().displayName">
              <input auraInput [id]="ids.displayName" name="displayName" autocomplete="off" [attr.maxlength]="limits.displayName" [value]="name()" [disabled]="saving()" #nameBox (input)="update('displayName', nameBox.value)" />
            </aura-field>
            <aura-field label="Description" [for]="ids.description" help="One line. Shown in the personality picker." [error]="errors().description">
              <input auraInput [id]="ids.description" name="description" autocomplete="off" [attr.maxlength]="limits.description" [value]="description()" [disabled]="saving()" #descriptionBox (input)="update('description', descriptionBox.value)" />
            </aura-field>
            <aura-field label="How it talks" [for]="ids.behavioralInstructions" help="Write it like you'd brief a person. Tone, length, what to avoid." [error]="errors().behavioralInstructions">
              <textarea auraInput class="grow-box" [id]="ids.behavioralInstructions" name="behavioralInstructions" rows="5" [attr.maxlength]="limits.behavioralInstructions" [value]="instructions()" [disabled]="saving()" #howBox (input)="update('behavioralInstructions', howBox.value)"></textarea>
            </aura-field>

            <aura-persona-try-it context="create" [draft]="draft()" [headingLevel]="3" />

            <div class="foot">
              <p class="meta">Nothing is saved until you choose Save personality.</p>
              <div class="actions">
                <button auraButton type="button" variant="ghost" [disabled]="saving()" (click)="cancel()">Cancel</button>
                <button auraButton type="submit" variant="primary" [busy]="saving()">{{ saving() ? 'Saving…' : 'Save personality' }}</button>
              </div>
            </div>
          </form>
        }
      </div>
    </aura-page>

    <aura-dialog [open]="discardOpen()" title="Discard this new personality?" role="alertdialog" size="sm" (closed)="keepEditing()">
      <p class="dialog-copy">{{ discardCopy() }}</p>
      <div dialogActions>
        <button auraButton type="button" (click)="keepEditing()">Keep editing</button>
        <button auraButton type="button" variant="danger" (click)="discard()">Discard</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: block; }
    .crumb { align-items: center; align-self: flex-start; border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; font: var(--text-meta); font-weight: 600; gap: 6px; min-height: 24px; text-decoration: none; }
    .crumb:hover { text-decoration: underline; }
    .title { font: var(--text-section); margin: 0; }
    .lede { color: var(--text-muted); margin: 4px 0 0; max-width: 65ch; }
    .column { display: flex; flex-direction: column; gap: var(--space-4); max-width: 760px; width: 100%; }
    .form { box-sizing: border-box; display: flex; flex-direction: column; gap: 20px; min-width: 0; }
    .banner-row { align-items: center; display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: space-between; }
    .detail { color: var(--text-muted); display: block; font: var(--text-meta); overflow-wrap: anywhere; }
    .grow-box { field-sizing: content; line-height: 1.5; max-height: calc(14 * 1.5em + 22px); min-height: calc(5 * 1.5em + 22px); overflow-y: auto; resize: vertical; }
    .foot { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; padding-top: var(--space-4); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
    .dialog-copy { color: var(--text-muted); margin: 0; overflow-wrap: anywhere; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) { .actions { width: 100%; } .actions button { flex: 1 1 auto; } }
  `],
})
export class PersonaCreatePageComponent implements PersonaCreateLeaveCheck {
  readonly store = inject(PersonaStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(AuraToastService);
  private readonly preferences = inject(AuraPreferencesService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly hubTitle = ASSISTANTS_HUB_TITLE;
  readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  readonly hubTabs = ASSISTANTS_HUB_TABS;
  readonly ids = FIELD_IDS;
  readonly limits = PERSONA_CREATE_LIMITS;
  readonly returnTo = safeReturnTo(this.route.snapshot.queryParamMap.get('returnTo'));
  /** Comes back to this exact page (keeps ?returnTo=). */
  readonly signInHref = computed(() => personaSignInUrl(this.currentUrl()));

  readonly name = signal(this.store.builderDraft().displayName);
  readonly description = signal(this.store.builderDraft().description);
  readonly instructions = signal(this.store.builderDraft().behavioralInstructions);
  readonly draft = computed<PersonaDraft>(() => ({ displayName: this.name(), description: this.description(), behavioralInstructions: this.instructions() }));
  readonly submitted = signal(false);
  readonly saving = signal(false);
  readonly saveFailed = signal(false);
  readonly discardOpen = signal(false);
  private readonly savedAuthFailure = signal<PersonaSessionProblem>(null);
  private readonly currentUrl = signal(this.router.serializeUrl(this.router.createUrlTree(['/personas/new'], { queryParams: this.route.snapshot.queryParams })));

  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());
  readonly errors = computed<PersonaCreateErrors>(() => (this.submitted() ? personaCreateErrors(this.draft()) : {}));
  readonly dirty = computed(() => Boolean(this.name().trim() || this.description().trim() || this.instructions().trim()));
  readonly discardCopy = computed(() => personaDiscardCopy(this.draft()));
  readonly backLabel = computed(() => (this.returnTo ? returnToLabel(this.returnTo) : 'Personalities'));
  readonly exitUrl = computed(() => this.returnTo ?? '/personas');
  /** 401/403 from saving, or from the store's first load of this session. */
  readonly authFailure = computed(() => this.savedAuthFailure() ?? personaSessionProblem(this.store));

  private leaving = false;
  private pendingLeave: ((leave: boolean) => void) | null = null;
  private readonly initialResetEpoch = this.store.resetEpoch();

  constructor() {
    // Session reset (401/403, sign-out): the store clears the draft; mirror it so nothing leaks into the next session.
    effect(() => {
      if (this.store.resetEpoch() === this.initialResetEpoch) return;
      const reset = this.store.builderDraft();
      this.name.set(reset.displayName);
      this.description.set(reset.description);
      this.instructions.set(reset.behavioralInstructions);
      this.submitted.set(false);
      this.saving.set(false);
      this.saveFailed.set(false);
    });
  }

  update(field: PersonaCreateField, value: string): void {
    (field === 'displayName' ? this.name : field === 'description' ? this.description : this.instructions).set(value);
    this.store.setBuilderDraft(this.draft());
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  async save(): Promise<void> {
    if (this.saving()) return;
    this.submitted.set(true);
    const errors = personaCreateErrors(this.draft());
    const first = PERSONA_CREATE_COPY.order.find((field) => errors[field]);
    if (first) { this.focus(`#${FIELD_IDS[first]}`); return; }

    const draft: PersonaDraft = { displayName: this.name().trim(), description: this.description().trim(), behavioralInstructions: this.instructions().trim() };
    this.saving.set(true);
    this.saveFailed.set(false);
    this.store.setBuilderDraft(this.draft());
    const ok = await this.store.create(draft);
    this.saving.set(false);
    if (!ok) {
      const auth = sessionProblemFromStatus(this.store.lastFailureStatus());
      if (auth) this.savedAuthFailure.set(auth);
      else this.saveFailed.set(true);
      return;
    }

    const created = this.store.lastCreated();
    this.leaving = true;
    this.store.resetBuilderDraft();
    this.store.invalidatePreview();
    if (this.returnTo && created) {
      // New assistant confirms "Saved … and picked it." itself, so no toast here.
      await this.router.navigateByUrl(returnUrlWithPick(this.returnTo, created.currentRevisionId));
      return;
    }
    if (created) {
      this.toast.show({
        message: `Saved ${created.displayName}.`, tone: 'success', actionLabel: 'Use it in an assistant',
        action: () => void this.router.navigateByUrl(returnUrlWithPick('/agents/new', created.currentRevisionId)),
      });
      await this.router.navigate(['/personas', created.id]);
      return;
    }
    this.toast.show({ message: 'Saved.', tone: 'success' });
    await this.router.navigateByUrl('/personas');
  }

  cancel(): void {
    if (this.dirty()) { this.discardOpen.set(true); return; }
    this.leaving = true;
    void this.router.navigateByUrl(this.exitUrl());
  }

  keepEditing(): void {
    this.discardOpen.set(false);
    this.resolveLeave(false);
  }

  discard(): void {
    this.discardOpen.set(false);
    this.leaving = true;
    this.store.resetBuilderDraft();
    this.store.invalidatePreview();
    this.name.set(''); this.description.set(''); this.instructions.set('');
    this.toast.show({ message: 'Discarded the new personality.' });
    if (this.pendingLeave) { this.resolveLeave(true); return; }
    void this.router.navigateByUrl(this.exitUrl());
  }

  /** Route guard hook: ask before leaving with something typed. */
  canLeave(): boolean | Promise<boolean> {
    if (this.leaving || !this.dirty() || this.authFailure()) return true;
    this.resolveLeave(false);
    this.discardOpen.set(true);
    return new Promise<boolean>((resolve) => { this.pendingLeave = resolve; });
  }

  private resolveLeave(leave: boolean): void {
    const pending = this.pendingLeave;
    this.pendingLeave = null;
    pending?.(leave);
  }

  private focus(selector: string): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus());
  }
}
