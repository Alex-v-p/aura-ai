import { ChangeDetectionStrategy, Component, computed, inject, signal, type OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  IconButtonComponent,
  IconComponent,
  LoadingStateComponent,
  MenuComponent,
  MenuItemComponent,
  MenuSeparatorComponent,
  MenuTriggerDirective,
  NoPermissionComponent,
  PillComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { BriefingStore } from './briefing-store';
import { briefingStatusLabel, type BriefingSchedule } from './briefing-models';
import { deviceTimeZone, lastResultFact, scheduleSourcesFact, scheduleTimeFact } from './briefing-format';

export interface BriefingListActionError { readonly title: string; readonly message: string; readonly unknown: boolean }

/** Plain wording for a failed Pause/Resume; 0/5xx means the outcome is unknown. */
export function briefingListActionError(name: string, pausing: boolean, status: number | null): BriefingListActionError {
  const verb = pausing ? 'pause' : 'resume';
  if (status === null || status === 0 || status >= 500) return { title: `We're not sure ${name} ${pausing ? 'paused' : 'resumed'}`, message: "Aura didn't get an answer in time. Refresh to see where it stands before trying again.", unknown: true };
  if (status === 409) return { title: `Couldn't ${verb} ${name}`, message: 'It changed somewhere else. Nothing was changed here. Refresh and try again.', unknown: false };
  if (status === 404) return { title: `Couldn't ${verb} ${name}`, message: 'It may have been deleted. Refresh the list.', unknown: false };
  return { title: `Couldn't ${verb} ${name}`, message: 'Nothing was changed. Try again.', unknown: false };
}

/** BRF-01 / BRF-13 / BRF-15: the Briefings tab (cards, card menu, empty/loading/error/session states). */
@Component({
  selector: 'aura-briefing-list',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconButtonComponent, IconComponent, EmptyStateComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, NoPermissionComponent, PillComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './briefing-list.component.html',
  styleUrl: './briefing-list.component.css',
})
export class BriefingListComponent implements OnInit {
  readonly store = inject(BriefingStore);
  private readonly router = inject(Router);
  private readonly toasts = inject(AuraToastService);
  private readonly device = deviceTimeZone();

  /** The list does not show deleted schedules (they leave the list on delete). */
  readonly schedules = computed(() => this.store.schedules().filter((schedule) => schedule.status !== 'deleted'));
  /** errorStatus can outlive its notice (load() clears only the notice), so a session banner needs both. */
  private readonly failure = computed(() => this.store.notice() === null ? null : this.store.errorStatus());
  readonly sessionEnded = computed(() => this.failure() === 401);
  readonly forbidden = computed(() => this.failure() === 403);
  /** Status of the last failed list load (captured in refresh, so a failed card action never shows as a list failure). */
  private readonly loadStatus = signal<number | null>(null);
  readonly loadFailed = computed(() => { const status = this.loadStatus(); return status !== null && status !== 401 && status !== 403 && !this.sessionEnded() && !this.forbidden(); });
  /** A failed Pause/Resume from a card menu, shown next to the list (BRF-07 error). */
  readonly actionError = signal<BriefingListActionError | null>(null);
  readonly showSkeleton = computed(() => this.store.loading() && !this.schedules().length);
  readonly countLabel = computed(() => { const count = this.schedules().length; return `${count} briefing${count === 1 ? '' : 's'}`; });

  ngOnInit(): void { void this.refresh(); }

  async refresh(): Promise<void> {
    this.actionError.set(null);
    await this.store.load();
    const failed = this.store.notice() !== null;
    this.loadStatus.set(failed ? this.store.errorStatus() ?? 0 : null);
    if (!failed) await this.store.loadLatestOccurrences();
  }

  statusLabel(schedule: BriefingSchedule): string { return briefingStatusLabel(schedule.status); }
  timeFact(schedule: BriefingSchedule): string { return scheduleTimeFact(schedule, this.device); }
  sourcesFact(schedule: BriefingSchedule): string { return scheduleSourcesFact(schedule, this.store.calendarNameById()); }
  resultFact(schedule: BriefingSchedule): string { return lastResultFact(schedule, this.store.latestOccurrences()[schedule.id]); }

  open(schedule: BriefingSchedule): void { void this.router.navigate(['/briefings', schedule.id]); }

  /** Delete lives on the briefing page (scope checkboxes); the menu opens it there. */
  requestDelete(schedule: BriefingSchedule): void { void this.router.navigate(['/briefings', schedule.id], { queryParams: { action: 'delete' } }); }

  async togglePause(schedule: BriefingSchedule): Promise<void> {
    const pausing = schedule.status === 'active';
    this.actionError.set(null);
    const ok = await this.store.pauseOrResume(schedule);
    if (!ok) { this.reportActionFailure(schedule, pausing); return; }
    if (pausing) {
      this.toasts.undo(`${schedule.displayName} paused.`, () => { void this.undoPause(schedule.id); });
    } else {
      this.toasts.show({ message: `${schedule.displayName} resumed.`, tone: 'success' });
    }
  }

  signIn(): void {
    if (typeof window === 'undefined') return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  }

  private async undoPause(id: string): Promise<void> {
    const current = this.store.schedules().find((item) => item.id === id);
    if (current?.status !== 'paused') return;
    if (await this.store.pauseOrResume(current)) this.toasts.show({ message: `${current.displayName} resumed.`, tone: 'success' });
    else this.reportActionFailure(current, false);
  }

  private reportActionFailure(schedule: BriefingSchedule, pausing: boolean): void {
    const status = this.store.errorStatus();
    if (status === 401 || status === 403) return; // the session banners take over
    this.actionError.set(briefingListActionError(schedule.displayName, pausing, status));
  }
}
