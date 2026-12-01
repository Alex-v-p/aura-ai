import { ChangeDetectionStrategy, Component, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CalendarStore } from '@aura/aura/integrations/calendar';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import {
  AuraToastService, ButtonComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent,
  NoPermissionComponent, PageComponent, PageHeaderComponent, PillComponent, StatePanelComponent, StatusMessageComponent, type AuraIconName,
} from '@aura/shared/ui';
import { pageStateFor } from './briefing-detail.component';
import { AUTOMATIONS_HUB_DESCRIPTION, AUTOMATIONS_HUB_TABS, AUTOMATIONS_HUB_TITLE } from './briefing-format';
import { BriefingStore } from './briefing-store';
import {
  briefingDayLabel, briefingTimeLabel, isOccurrencePending, occurrencePlainStatus, sourceCompletenessSentence,
  type BriefingOccurrence, type BriefingPlainStatus, type BriefingResult, type BriefingSchedule,
} from './briefing-models';


type PageState = 'loading' | 'ready' | 'not-found' | 'session' | 'forbidden' | 'error';
interface SourceChip { readonly label: string; readonly icon: AuraIconName; readonly route: string }

/** Splits stored briefing text into paragraphs (blank-line separated); single line breaks are kept by CSS. */
export function briefingParagraphs(content: string): ReadonlyArray<string> { return content.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean); }

/**
 * `/briefings/:id/occurrences/:occurrenceId`: the full read of one past briefing (BRF-11), deleting its
 * text (BRF-12), not found / session / no permission (BRF-15) and its Advanced section (BRF-16).
 */
@Component({
  selector: 'aura-briefing-occurrence',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, IconComponent, PillComponent, DialogComponent, StatusMessageComponent,
    EmptyStateComponent, LoadingStateComponent, ErrorStateComponent, NoPermissionComponent, StatePanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './briefing-occurrence.component.html',
  styleUrl: './briefing-occurrence.component.css',
})
export class BriefingOccurrenceComponent {
  /** Route param, kept as a signal so the page reloads when it changes. */
  readonly scheduleIdValue = signal('');
  @Input({ required: true }) set scheduleId(value: string) { this.scheduleIdValue.set(value); }
  /** Route param, kept as a signal so the page reloads when it changes. */
  readonly occurrenceIdValue = signal('');
  @Input({ required: true }) set occurrenceId(value: string) { this.occurrenceIdValue.set(value); }

  readonly store = inject(BriefingStore);
  private readonly calendar = inject(CalendarStore);
  private readonly documents = inject(DocumentsStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(AuraToastService);
  readonly tabs = AUTOMATIONS_HUB_TABS;
  readonly hubTitle = AUTOMATIONS_HUB_TITLE;
  readonly hubDescription = AUTOMATIONS_HUB_DESCRIPTION;

  private readonly loadedKey = signal<string | null>(null);
  private readonly loadStatus = signal<number | null>(null);
  readonly schedule = signal<BriefingSchedule | null>(null);
  readonly deleteOpen = signal(false);
  readonly deleting = signal(false);
  readonly deleteFailed = signal(false);
  /** Route key whose ?action=delete-text was already handled (reset when the route ids change). */
  private deleteActionHandledFor: string | null = null;

  private readonly key = computed(() => `${this.scheduleIdValue()}/${this.occurrenceIdValue()}`);
  readonly occurrence = computed<BriefingOccurrence | null>(() => { const value = this.store.selectedOccurrence(); return value && value.id === this.occurrenceIdValue() ? value : null; });
  readonly result = computed<BriefingResult | null>(() => { const value = this.store.selectedResult(); const occurrence = this.occurrence(); return value && occurrence && value.id === occurrence.resultId ? value : null; });
  /** Deleted on the server, or deleted earlier in this session (the store's removedResultIds survives leaving the page). */
  readonly textRemoved = computed(() => {
    const result = this.result(); const resultId = this.occurrence()?.resultId;
    return Boolean(result && (result.status === 'deleted' || result.content === null)) || (resultId != null && this.store.removedResultIds().has(resultId));
  });
  readonly paragraphs = computed(() => { const content = this.result()?.content; return content && !this.textRemoved() ? briefingParagraphs(content) : []; });
  readonly pageState = computed<PageState>(() => {
    if (this.occurrence()) return 'ready';
    const live = this.store.errorStatus();
    if (live === 401) return 'session';
    if (live === 403) return 'forbidden';
    if (this.loadedKey() !== this.key()) return 'loading';
    return pageStateFor(this.loadStatus());
  });
  readonly plain = computed<BriefingPlainStatus | null>(() => {
    const occurrence = this.occurrence(); if (!occurrence) return null;
    return this.textRemoved() ? { label: 'Text removed', tone: 'neutral', hint: 'The date is kept.' } : occurrencePlainStatus(occurrence.status);
  });
  readonly dayLabel = computed(() => { const occurrence = this.occurrence(); return occurrence ? briefingDayLabel(`${occurrence.dueLocalDate}T12:00:00Z`, 'UTC') : ''; });
  readonly deleteDescription = computed(() => `The briefing from ${this.dayLabel()} stays in Past briefings with its date, but the text is gone for good. Aura can't write it again.`);
  readonly itemTitle = computed(() => `Briefing from ${this.dayLabel()}`);
  readonly backLabel = computed(() => { const schedule = this.schedule(); return schedule ? `Back to ${schedule.displayName}` : 'Back to the briefing'; });
  readonly whenLine = computed(() => {
    const occurrence = this.occurrence(); if (!occurrence) return '';
    const zone = occurrence.timeZone;
    if (this.textRemoved()) return `Ran at ${briefingTimeLabel(occurrence.finishedAt ?? occurrence.dueAt, zone)}`;
    if ((occurrence.status === 'completed' || occurrence.status === 'partial') && occurrence.finishedAt) return `Ready at ${briefingTimeLabel(occurrence.finishedAt, zone)}`;
    return `${briefingDayLabel(occurrence.dueAt, zone)} at ${briefingTimeLabel(occurrence.dueAt, zone)}`;
  });
  readonly calendarDisconnected = computed(() => this.calendar.connection() !== null && !this.calendar.connected());
  readonly canDeleteText = computed(() => Boolean(this.result()?.content) && !this.textRemoved());
  readonly delivered = computed(() => { const status = this.occurrence()?.status; return status === 'completed' || status === 'partial'; });
  readonly sourceChips = computed<ReadonlyArray<SourceChip>>(() => {
    const schedule = this.schedule(); if (!schedule) return [];
    const calendars = new Map(this.calendar.calendars().map((item) => [item.id, item.displayName]));
    const files = new Map(this.documents.documents().items.map((item) => [item.id, item.filename]));
    const chips: SourceChip[] = [];
    const calendarNames = schedule.sources.calendarIds.map((id) => calendars.get(id));
    if (calendarNames.every(Boolean)) calendarNames.forEach((name) => chips.push({ label: name as string, icon: 'calendar', route: '/integrations/calendar' }));
    else chips.push({ label: `${schedule.sources.calendarIds.length} ${schedule.sources.calendarIds.length === 1 ? 'calendar' : 'calendars'}`, icon: 'calendar', route: '/integrations/calendar' });
    const fileNames = schedule.sources.documentIds.map((id) => files.get(id));
    if (fileNames.every(Boolean)) fileNames.forEach((name) => chips.push({ label: name as string, icon: 'file-text', route: '/documents' }));
    else chips.push({ label: `${schedule.sources.documentIds.length} ${schedule.sources.documentIds.length === 1 ? 'file' : 'files'}`, icon: 'file-text', route: '/documents' });
    chips.push({ label: 'Your reminders', icon: 'bell', route: '/reminders' });
    return chips;
  });

  constructor() {
    effect(() => { const scheduleId = this.scheduleIdValue(); const occurrenceId = this.occurrenceIdValue(); if (scheduleId && occurrenceId) untracked(() => void this.load(scheduleId, occurrenceId)); });
  }

  async load(scheduleId = this.scheduleIdValue(), occurrenceId = this.occurrenceIdValue()): Promise<void> {
    const key = `${scheduleId}/${occurrenceId}`;
    this.deleteFailed.set(false); this.loadedKey.set(null);
    const known = this.store.schedules().find((item) => item.id === scheduleId) ?? null;
    this.schedule.set(known);
    const [occurrence, schedule] = await Promise.all([
      this.store.inspectOccurrence(scheduleId, occurrenceId),
      known ? Promise.resolve(known) : this.store.fetchSchedule(scheduleId),
    ]);
    if (key !== this.key()) return;
    let status = occurrence ? null : this.store.errorStatus();
    if (!occurrence && status === null) { status = (await this.store.readStatus(scheduleId, occurrenceId)) ?? 0; if (key !== this.key()) return; }
    this.loadStatus.set(status);
    this.schedule.set(schedule);
    this.loadedKey.set(key);
    if (occurrence && this.deleteActionHandledFor !== key && this.route.snapshot.queryParamMap.get('action') === 'delete-text') {
      this.deleteActionHandledFor = key;
      if (this.canDeleteText()) this.openDelete();
      void this.router.navigate([], { relativeTo: this.route, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  failureReason(occurrence: BriefingOccurrence): string {
    if (this.calendarDisconnected()) return "Aura couldn't read your calendar. Reconnect it so the next one arrives.";
    if (occurrence.sourceCompleteness === 'unavailable') return "Aura couldn't read the calendars and files you picked.";
    return "Something went wrong while Aura was writing it. Nothing else was affected.";
  }
  completenessSentence(occurrence: BriefingOccurrence): string { return sourceCompletenessSentence(this.result()?.sourceCompleteness ?? occurrence.sourceCompleteness); }
  isPending(occurrence: BriefingOccurrence): boolean { return isOccurrencePending(occurrence.status); }

  openDelete(): void { this.deleteFailed.set(false); this.deleteOpen.set(true); }
  closeDelete(): void { if (this.deleting()) return; this.deleteOpen.set(false); this.deleteFailed.set(false); }
  async confirmDelete(): Promise<void> {
    const result = this.result(); if (!result || this.deleting()) return;
    this.deleting.set(true); this.deleteFailed.set(false);
    const ok = await this.store.deleteResult(result);
    this.deleting.set(false);
    if (ok) { this.deleteOpen.set(false); this.toast.show({ message: 'Text deleted. The date is kept.', tone: 'success' }); return; }
    const status = this.store.errorStatus();
    if (status === 401 || status === 403) { this.deleteOpen.set(false); return; }
    this.deleteFailed.set(true);
  }

  signIn(): void {
    if (typeof window === 'undefined') return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  }
}
