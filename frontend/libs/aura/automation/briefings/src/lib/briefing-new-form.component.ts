import { ChangeDetectionStrategy, Component, HostListener, computed, effect, inject, signal, untracked, type OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AgentStore, isBuiltInAuraAgent } from '@aura/aura/interaction/agents';
import {
  AuraInputDirective,
  AuraToastService,
  ButtonComponent,
  DialogComponent,
  FieldComponent,
  IconComponent,
  NoPermissionComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { BriefingStore } from './briefing-store';
import { briefingClock, emptyBriefingDraft, type BriefingDraft } from './briefing-models';
import { defaultBriefingDraft, deviceTimeZone, firstRunLabel, friendlyFieldError, timeZoneCity, timeZoneOptions, DEFAULT_BRIEFING_NAME, DEFAULT_BRIEFING_TIME } from './briefing-format';
import { BriefingSourcesFieldsComponent } from './briefing-sources-fields.component';

interface AssistantOption { readonly revisionId: string; readonly label: string; readonly name: string; readonly revision: number; readonly isDefault: boolean }

const FIELD_ORDER: ReadonlyArray<readonly [string, string]> = [
  ['displayName', 'briefing-display-name'], ['localTime', 'briefing-local-time'], ['agentRevisionId', 'briefing-agent-revision'],
  ['timeZone', 'briefing-timezone'], ['calendarIds', 'briefing-include-heading'], ['documentIds', 'briefing-include-heading'],
];

function sameDraft(a: BriefingDraft, b: BriefingDraft): boolean { return JSON.stringify(a) === JSON.stringify(b); }

/** BRF-02 / BRF-04 / BRF-05: /briefings/new (defaults, per-field errors, capability and session banners, discard confirm). */
@Component({
  selector: 'aura-briefing-new-form',
  standalone: true,
  imports: [RouterLink, AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, IconComponent, NoPermissionComponent, SkeletonComponent, StatusMessageComponent, BriefingSourcesFieldsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './briefing-new-form.component.html',
  styleUrl: './briefing-new-form.component.css',
})
export class BriefingNewFormComponent implements OnInit {
  readonly store = inject(BriefingStore);
  private readonly agents = inject(AgentStore);
  private readonly router = inject(Router);
  private readonly toasts = inject(AuraToastService);
  readonly device = deviceTimeZone();

  readonly discardOpen = signal(false);
  readonly createFailed = signal(false);
  private assistantTouched = false;
  /** In-memory copy so a 401 (which resets the store) keeps the draft on this page. Sign-in reloads the app, so it never crosses sessions. */
  private keptDraft: BriefingDraft | null = null;

  readonly draft = this.store.draft;
  readonly agentsLoading = computed(() => this.store.agentsLoading() && !this.store.eligibleAgentRevisions().length);
  readonly assistantOptions = computed((): ReadonlyArray<AssistantOption> => {
    const profiles = this.store.activeAgents();
    const options = this.store.eligibleAgentRevisions().map((revision) => {
      const profile = profiles.find((item) => item.currentRevisionId === revision.revisionId);
      const isDefault = profile ? isBuiltInAuraAgent(profile) : false;
      const name = profile?.displayName || revision.displayName;
      return { revisionId: revision.revisionId, name, revision: revision.revision, isDefault, label: isDefault ? `${name} (default)` : name };
    });
    return [...options].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  });
  /** Active assistants that cannot write briefings are listed but disabled, with the only reason the client knows. */
  readonly unavailableAssistants = computed(() => {
    const eligible = new Set(this.store.eligibleAgentRevisions().map((revision) => revision.revisionId));
    return this.store.activeAgents().filter((profile) => !eligible.has(profile.currentRevisionId)).map((profile) => ({ id: profile.id, label: `${profile.displayName}: can't write briefings` }));
  });
  readonly selectedAssistant = computed(() => this.assistantOptions().find((option) => option.revisionId === this.draft().agentRevisionId) ?? null);
  readonly timeZones = computed(() => timeZoneOptions(this.device, this.draft().timeZone));
  readonly timeHelp = computed(() => { const zone = this.draft().timeZone; return zone ? `Every day, ${timeZoneCity(zone)} time.` : 'Every day.'; });
  readonly firstRun = computed(() => firstRunLabel(this.draft().localTime, this.draft().timeZone));
  readonly failure = computed(() => this.store.notice() === null ? null : this.store.errorStatus());
  readonly sessionEnded = computed(() => this.failure() === 401);
  readonly forbidden = computed(() => this.failure() === 403);
  readonly capabilityUnavailable = computed(() => this.store.capabilityFailed() || (Boolean(this.store.errors()['capability']) && this.store.capabilities() !== null));
  readonly sourcesNotReady = computed(() => !this.store.sourcesComplete());
  readonly canCreate = computed(() => !this.store.saving() && Boolean(this.store.capabilities()) && this.store.sourcesComplete());
  readonly sourcesError = computed(() => {
    const message = this.store.errors()['sources'];
    if (!message) return null;
    return message.includes('no longer authorized') ? "Some of your picks can't be used any more, so we unticked them. Review your picks and try again." : 'Wait for your calendars and files to finish loading, then try again.';
  });
  readonly dirty = computed(() => {
    const draft = this.draft();
    const defaultAssistant = this.assistantOptions()[0]?.revisionId ?? '';
    return draft.displayName !== DEFAULT_BRIEFING_NAME || draft.localTime !== DEFAULT_BRIEFING_TIME || draft.timeZone !== this.device || draft.calendarIds.length > 0 || draft.documentIds.length > 0 || (draft.agentRevisionId !== '' && draft.agentRevisionId !== defaultAssistant);
  });

  constructor() {
    // Pick the default assistant once assistants load, unless the person already chose one.
    effect(() => {
      const options = this.assistantOptions(); const current = this.draft().agentRevisionId;
      untracked(() => {
        if (this.assistantTouched || !options.length) return;
        if (!current || !options.some((option) => option.revisionId === current)) this.store.setDraft({ agentRevisionId: options[0].revisionId });
      });
    });
    // Keep the draft on this page when the session ends (the store clears private state on 401).
    effect(() => {
      const draft = this.draft(); const status = this.store.errorStatus();
      untracked(() => {
        if (status === 401) { if (this.keptDraft && sameDraft(draft, emptyBriefingDraft())) this.restore(this.keptDraft); return; }
        if (!sameDraft(draft, emptyBriefingDraft())) this.keptDraft = draft;
      });
    });
  }

  ngOnInit(): void {
    if (sameDraft(this.draft(), emptyBriefingDraft())) this.store.setDraft(defaultBriefingDraft(this.device));
    // The root store loads sources at start-up (and on Retry sources); only the capability is re-checked here (deduplicated).
    if (!this.store.capabilities()) void this.store.loadCapabilities();
  }

  fieldError(key: string): string | null { return friendlyFieldError(key, this.store.errors()[key]); }
  setName(value: string): void { this.store.setDraft({ displayName: value }); }
  setTime(value: string): void { this.store.setDraft({ localTime: value }); }
  setTimeZone(value: string): void { this.store.setDraft({ timeZone: value }); }
  setAssistant(value: string): void { this.assistantTouched = true; this.store.setDraft({ agentRevisionId: value }); }
  zoneLabel(zone: string): string { return zone === this.device ? `${zone} (this device)` : zone; }

  async submit(): Promise<void> {
    if (!this.canCreate()) return;
    const snapshot = this.draft();
    this.createFailed.set(false);
    const schedule = await this.store.create();
    if (schedule) {
      this.keptDraft = null;
      this.toasts.show({ message: `Briefing scheduled for ${briefingClock(schedule.cadence.localTime)}.`, tone: 'success' });
      void this.router.navigate(['/briefings', schedule.id]);
      return;
    }
    if (this.store.errorStatus() === 401) { this.restore(snapshot); return; }
    if (Object.keys(this.store.errors()).length) { this.focusFirstError(); return; }
    if (this.store.notice()) this.createFailed.set(true);
  }

  retryCapabilities(): void { void Promise.all([this.store.reloadCapabilities(), this.store.retrySources()]); }

  cancel(): void { if (this.dirty()) this.discardOpen.set(true); else this.leave(); }
  keepDraft(): void { this.discardOpen.set(false); }
  confirmDiscard(): void {
    this.discardOpen.set(false); this.keptDraft = null; this.store.clearDraft();
    this.toasts.show({ message: 'Draft discarded.' });
    this.leave();
  }

  signIn(): void {
    if (typeof window === 'undefined') return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  }

  /** Esc leaves the form for the list; the draft stays in the store for the next visit. */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (this.discardOpen() || event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('aura-menu, dialog')) return;
    this.leave();
  }

  private leave(): void { void this.router.navigate(['/briefings']); }

  private restore(draft: BriefingDraft): void {
    const { calendarIds, documentIds, ...fields } = draft;
    this.store.setDraft({ ...fields, calendarIds: [...calendarIds], documentIds: [...documentIds] });
    this.keptDraft = draft;
  }

  private focusFirstError(): void {
    const errors = this.store.errors();
    const target = FIELD_ORDER.find(([key]) => errors[key])?.[1];
    if (target && typeof document !== 'undefined') queueMicrotask(() => document.getElementById(target)?.focus());
  }
}
