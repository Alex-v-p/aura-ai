import { ChangeDetectionStrategy, Component, DestroyRef, Injector, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { Reminder } from '@aura/aura-api-client';
import { ButtonComponent, ChipComponent, DrawerComponent, PageComponent, PageHeaderComponent } from '@aura/shared/ui';
import { agendaCount, buildAgenda } from './reminder-agenda';
import { ReminderComposerComponent, type ReminderComposerPrefill } from './reminder-composer.component';
import { ReminderDetailDrawerComponent } from './reminder-detail-drawer.component';
import { deviceTimeZone, timeZoneCity } from './reminder-format';
import { ReminderHistoryComponent } from './reminder-history.component';
import { AUTOMATIONS_DESCRIPTION, AUTOMATIONS_HUB_TABS, AUTOMATIONS_TITLE, type ReminderRouteAction, type ReminderSeriesRouteAction } from './reminder-hub';
import type { ReminderSeries } from './reminder-models';
import { ReminderPageBannerComponent } from './reminder-page-banner.component';
import { ReminderSeriesViewComponent } from './reminder-series-view.component';
import { ReminderStore } from './reminder-store';
import { ReminderUpcomingComponent } from './reminder-upcoming.component';

type ReturnFocusState = { readonly returnFocusRequested?: boolean; readonly returnFocusId?: string | null };
function boundedFocusId(value: unknown, prefix: string): string | null { return typeof value === 'string' && value.startsWith(`${prefix}-`) && value.length <= 160 && /^[A-Za-z0-9_-]+$/.test(value) ? value : null; }

/**
 * Routed host for `/reminders`, `/reminders/:id` (drawer open) and `/reminders/series/:seriesId`
 * (the repeating reminder page). Upcoming agenda, History, composer and page banners live here;
 * the detail drawer and series page are their own components.
 */
@Component({
  selector: 'aura-reminders-page',
  standalone: true,
  imports: [PageComponent, PageHeaderComponent, ButtonComponent, ChipComponent, DrawerComponent, ReminderPageBannerComponent, ReminderUpcomingComponent, ReminderHistoryComponent, ReminderComposerComponent, ReminderDetailDrawerComponent, ReminderSeriesViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reminders-page.component.html',
  styleUrl: './reminders-page.component.css',
})
export class RemindersPageComponent {
  readonly store = inject(ReminderStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  readonly tabs = AUTOMATIONS_HUB_TABS;
  readonly title = AUTOMATIONS_TITLE;
  readonly description = AUTOMATIONS_DESCRIPTION;
  readonly timeZoneNote = `Times are in your timezone (${timeZoneCity(deviceTimeZone())})`;
  readonly selectedId = signal<string | null>(null);
  readonly selectedSeriesId = signal<string | null>(null);
  readonly view = signal<'upcoming' | 'history'>('upcoming');
  readonly composerOpen = signal(false);
  readonly composerPrefill = signal<ReminderComposerPrefill | null>(null);
  readonly isPhone = signal(false);
  readonly upcomingCount = computed(() => agendaCount(buildAgenda(this.store.upcoming().items, this.store.series().items)));
  /** 401/403: lists are cleared and say why; the banner explains. */
  readonly signedOut = computed(() => this.store.errorStatus() === 401 || this.store.errorStatus() === 403);
  private readonly returnFocusState = this.readReturnFocusState();
  private returnFocusId: string | null = this.returnFocusState.returnFocusId ?? null;

  constructor() {
    effect(() => { if (this.store.resetEpoch() > 0) this.composerOpen.set(false); });
    this.watchPhone();
    this.route.paramMap.subscribe((params) => {
      const id = params.get('id'); const seriesId = params.get('seriesId');
      this.selectedId.set(id); this.selectedSeriesId.set(seriesId);
      if (!seriesId && !id && this.returnFocusState.returnFocusRequested) this.scheduleReturnFocus();
    });
    this.route.queryParamMap?.subscribe((params) => {
      this.view.set(params.get('view') === 'history' ? 'history' : 'upcoming');
      if (params.get('new') === '1') { this.openComposer(null); void this.router.navigate([], { relativeTo: this.route, queryParams: { new: null }, queryParamsHandling: 'merge', replaceUrl: true }); }
    });
    // The page is rebuilt on every route change (drawer open/close): keep the loaded pages when the last
    // load is fresh (within 60 s, the drawer round trip); otherwise reload so the list is never session-old.
    if (!this.route.snapshot?.paramMap?.get('seriesId') && !this.store.loadedRecently()) void this.store.load();
  }

  openComposer(prefill: ReminderComposerPrefill | null): void {
    this.composerPrefill.set(prefill);
    if (this.composerOpen()) { this.composerOpen.set(false); queueMicrotask(() => this.composerOpen.set(true)); return; }
    if (this.view() !== 'upcoming') this.setView('upcoming');
    this.composerOpen.set(true);
  }

  composerClosed(): void {
    this.composerOpen.set(false); this.composerPrefill.set(null);
    afterNextRender(() => (document.getElementById('new-reminder-button') as HTMLElement | null)?.focus(), { injector: this.injector });
  }

  /** The chip choice lives in the URL (?view=history) so it survives the drawer round trip and Back. */
  setView(view: 'upcoming' | 'history'): void {
    this.view.set(view);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { view: view === 'history' ? 'history' : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  remember(focusId: string): void { this.returnFocusId = focusId; }

  /** Row menu Edit / Delete open the detail drawer straight into that dialog. */
  openReminderAction(event: { readonly reminder: Reminder; readonly action: ReminderRouteAction }): void {
    const returnFocusId = `reminder-${event.reminder.id}`; this.returnFocusId = returnFocusId;
    void this.router.navigate(['/reminders', event.reminder.id], { queryParams: { action: event.action }, state: { returnFocusRequested: true, returnFocusId } satisfies ReturnFocusState });
  }

  /** Row menu Skip next / Edit repeat / Stop repeating open the repeating reminder page with that dialog. */
  openSeriesAction(event: { readonly series: ReminderSeries; readonly action: ReminderSeriesRouteAction }): void {
    const returnFocusId = `series-${event.series.id}`; this.returnFocusId = returnFocusId;
    void this.router.navigate(['/reminders/series', event.series.id], { queryParams: { action: event.action }, state: { returnFocusRequested: true, returnFocusId } satisfies ReturnFocusState });
  }

  closeDetail(): void {
    const returnFocusId = this.returnFocusId;
    this.selectedId.set(null);
    void this.router.navigate(['/reminders'], { queryParams: this.view() === 'history' ? { view: 'history' } : {}, state: { returnFocusRequested: true, returnFocusId } satisfies ReturnFocusState }).then(() => this.focusReturnTarget());
  }

  async retry(): Promise<void> { this.store.clearNotice(); await this.store.load(); }

  private watchPhone(): void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 760px)');
    const update = (): void => this.isPhone.set(query.matches);
    update();
    query.addEventListener?.('change', update);
    inject(DestroyRef).onDestroy(() => query.removeEventListener?.('change', update));
  }

  private focusReturnTarget(attempt = 0): void {
    if (typeof document === 'undefined') return;
    const target = (this.returnFocusId ? document.getElementById(this.returnFocusId) : null) ?? document.getElementById('reminders-heading');
    const trap = document.querySelector('aura-reminder-detail-drawer [role="dialog"]');
    if (target && (!trap || !trap.contains(target))) { if (target.id === 'reminders-heading') target.setAttribute('tabindex', '-1'); target.focus(); return; }
    // Router completion can precede the drawer leaving the document; retry on the next paint.
    if (attempt < 4 && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => this.focusReturnTarget(attempt + 1));
  }

  private scheduleReturnFocus(): void { afterNextRender(() => this.focusReturnTarget(), { injector: this.injector }); }

  private readReturnFocusState(): ReturnFocusState {
    const state = this.router.getCurrentNavigation()?.extras.state ?? (typeof history !== 'undefined' ? history.state : null);
    return { returnFocusRequested: state?.['returnFocusRequested'] === true, returnFocusId: boundedFocusId(state?.['returnFocusId'], 'reminder') ?? boundedFocusId(state?.['returnFocusId'], 'series') };
  }
}
