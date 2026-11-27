import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, type Params } from '@angular/router';
import type { DurableTaskSummary, TaskSourceKind } from '@aura/aura-api-client';
import {
  AuraToastService, BadgeComponent, ButtonComponent, ChipComponent, DialogComponent, DrawerComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent,
  IconButtonComponent, IconComponent, AuraInputDirective, LoadMoreComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuTriggerDirective,
  PageComponent, PageHeaderComponent, PillComponent, StatusMessageComponent, type AuraIconName, type AuraPillTone,
} from '@aura/shared/ui';
import { INBOX_DESCRIPTION, INBOX_TABS_LABEL, INBOX_TITLE, InboxHubTabs } from '@aura/aura/governance/approvals';
import { TaskDetailComponent } from './task-detail.component';
import { tasksLoginHref } from './tasks-api';
import { resolveTaskSource, taskSourceDetailExplanation, taskSourceLabel } from './tasks-models';
import {
  TASK_GROUP_LABELS, TASK_GROUP_ORDER, TASK_SOURCE_OPTIONS, formatTaskWhen, parseTaskDay, parseTaskSourceKind, parseTaskStatusGroup, taskDateRangeError, taskDayEnd, taskDayStart,
  taskDestinations, taskEmptyCopy, taskFailure, taskFilterCount, taskFilterSummary, taskKindIcon, taskKindLabel, taskKindTone, taskLine, taskPill, taskStatusGroup,
  taskStopCopy, taskTitle, type TaskFilterState, type TaskLike, type TaskLink, type TaskStatusGroup,
} from './tasks-presentation';
import { TasksStore } from './tasks-store';

export interface TaskRowMenuItem { readonly label: string; readonly icon: AuraIconName; readonly action: 'link' | 'stop' | 'retry'; readonly commands?: readonly string[] }
interface TaskRowNotice { readonly title: string; readonly text: string; readonly refresh: boolean }
export interface TaskRow {
  readonly task: DurableTaskSummary;
  readonly title: string;
  readonly kind: string;
  readonly line: string;
  readonly failed: boolean;
  readonly icon: AuraIconName;
  readonly tile: 'info' | 'accent' | 'neutral';
  readonly pill: { readonly label: string; readonly tone: AuraPillTone };
  readonly progress: number | null;
  readonly canStop: boolean;
  readonly canRetry: boolean;
  /** Try again is a normal button when it usually helps, a quiet one when the fix is elsewhere. */
  readonly retryVariant: 'secondary' | 'ghost';
  readonly pending: boolean;
  /** An unclear outcome waits for Refresh before Stop or Try again can be sent again. */
  readonly blocked: boolean;
  readonly menu: readonly TaskRowMenuItem[];
  readonly notice: TaskRowNotice | null;
}

/** The row to focus when the list comes back after the drawer closes (the route re-creates the page). */
let returnFocusTaskId: string | null = null;

/**
 * Inbox › Tasks (/tasks, /tasks/:id): the Inbox hub header, Running · Done · Failed chips
 * (/tasks?status=), More filters, the task list grouped Running · Failed · Done, row actions, and
 * the task detail drawer (a full page on phones). Boards: W2TaskList*, W2TaskOverlays*,
 * W2TaskStatesList{,2}, W2TaskDetail*, W2TaskFlows. Filters live in the URL so sign-in and
 * reloads come back to the same view.
 */
@Component({
  selector: 'aura-tasks-page',
  standalone: true,
  imports: [
    RouterLink, TaskDetailComponent, BadgeComponent, ButtonComponent, ChipComponent, DialogComponent, DrawerComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent,
    IconButtonComponent, IconComponent, AuraInputDirective, LoadMoreComponent, LoadingStateComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuTriggerDirective,
    PageComponent, PageHeaderComponent, PillComponent, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tasks-page.component.html',
  styleUrl: './tasks-page.component.css',
})
export class TasksPageComponent implements OnDestroy {
  readonly store = inject(TasksStore);
  readonly hub = inject(InboxHubTabs);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toasts = inject(AuraToastService);
  readonly INBOX_TITLE = INBOX_TITLE;
  readonly INBOX_DESCRIPTION = INBOX_DESCRIPTION;
  readonly INBOX_TABS_LABEL = INBOX_TABS_LABEL;
  readonly sourceOptions = TASK_SOURCE_OPTIONS;
  readonly groupLabels = TASK_GROUP_LABELS;

  readonly selectedId = signal<string | null>(null);
  readonly filters = signal<TaskFilterState>({ source: null, from: null, to: null });
  readonly group = computed(() => this.store.statusGroup());
  readonly filterCount = computed(() => taskFilterCount(this.filters()));
  readonly filterSummary = computed(() => taskFilterSummary(this.filters()));
  readonly empty = computed(() => taskEmptyCopy(this.group(), this.filters()));
  /** The Failed chip shows only while something failed (or while it is pressed, or the count is unknown). */
  readonly showFailedChip = computed(() => this.group() === 'failed' || this.store.groupCounts().failed !== 0);
  private readonly rowNotices = signal<ReadonlyMap<string, TaskRowNotice>>(new Map());

  readonly rows = computed<readonly TaskRow[]>(() => {
    const labels = this.store.taskLabels();
    const pending = this.store.pendingTaskIds();
    const notices = this.rowNotices();
    return this.store.items().map((task) => this.toRow(task, labels.get(task.id) ?? null, pending.has(task.id), notices.get(task.id) ?? null));
  });
  readonly sections = computed(() => {
    const rows = this.rows();
    const group = this.group();
    if (group) return [{ group, rows, heading: null as string | null }];
    return TASK_GROUP_ORDER
      .map((value) => {
        const inGroup = rows.filter((row) => taskStatusGroup(row.task.status) === value);
        return { group: value, rows: inGroup, heading: value === 'done' ? 'Done' : `${TASK_GROUP_LABELS[value]} · ${inGroup.length}` as string | null };
      })
      .filter((section) => section.rows.length);
  });

  // More filters (a dialog; desktop popover / phone bottom sheet are not shared pieces yet).
  readonly filtersOpen = signal(false);
  readonly draftSource = signal<TaskSourceKind | null>(null);
  readonly draftFrom = signal('');
  readonly draftTo = signal('');
  readonly draftError = computed(() => taskDateRangeError(this.draftFrom() || null, this.draftTo() || null));

  // Stop this task? (TASK-07), shared by rows and the drawer.
  readonly stopTarget = signal<TaskLike | null>(null);
  readonly stopping = signal(false);
  readonly stopRefused = signal(false);
  readonly stopCopy = computed(() => { const target = this.stopTarget(); return target ? taskStopCopy({ ...target, displayLabel: this.titleOf(target) }) : null; });

  readonly drawerTitle = computed(() => {
    const detail = this.store.selected();
    if (detail) return taskTitle(detail);
    return this.store.detailMissing() ? 'Task' : 'Loading task';
  });
  readonly drawerDescription = computed(() => {
    const detail = this.store.selected();
    return detail ? `${taskKindLabel(detail.sourceKind)} · started ${formatTaskWhen(detail.createdAt)}` : null;
  });

  private readonly paramSub = this.route.paramMap.subscribe((params) => this.applyTaskId(params.get('id')));
  private readonly querySub = this.route.queryParamMap.subscribe((params) => this.applyQuery({
    status: params.get('status'), source: params.get('source'), updatedFrom: params.get('updatedFrom'), updatedTo: params.get('updatedTo'),
  }));

  ngOnDestroy(): void {
    this.paramSub.unsubscribe();
    this.querySub.unsubscribe();
    const navigation = this.router.currentNavigation();
    const target = (navigation?.finalUrl ?? navigation?.extractedUrl)?.toString() ?? '';
    // Opening or closing a task re-creates this page; keep the rows so the list doesn't flash.
    if (/^\/tasks(?:[/?#]|$)/.test(target)) this.store.clearSelection();
    else this.store.clearRouteState();
  }

  open(id: string): void { void this.router.navigate(['/tasks', id], { queryParamsHandling: 'preserve' }); }
  back(): void { this.close(); }
  close(): void {
    returnFocusTaskId = this.selectedId();
    void this.router.navigate(['/tasks'], { queryParamsHandling: 'preserve' });
  }

  toggleChip(group: TaskStatusGroup): void { this.navigateList({ status: this.group() === group ? null : group }); }
  retryList(): void { void this.store.loadTasks(); }

  openFilters(): void {
    const filters = this.filters();
    this.draftSource.set(filters.source); this.draftFrom.set(filters.from ?? ''); this.draftTo.set(filters.to ?? '');
    this.filtersOpen.set(true);
  }
  clearDraft(): void { this.draftSource.set(null); this.draftFrom.set(''); this.draftTo.set(''); }
  applyFilters(): void {
    if (this.draftError()) return;
    this.filtersOpen.set(false);
    this.navigateList({ source: this.draftSource(), updatedFrom: parseTaskDay(this.draftFrom()), updatedTo: parseTaskDay(this.draftTo()) });
  }
  clearFilters(): void { this.navigateList({ source: null, updatedFrom: null, updatedTo: null }); }
  onDateInput(which: 'from' | 'to', event: Event): void {
    const value = (event.target as HTMLInputElement | null)?.value ?? '';
    if (which === 'from') this.draftFrom.set(value); else this.draftTo.set(value);
  }

  askStop(task: TaskLike): void {
    this.stopRefused.set(false);
    this.stopTarget.set(task);
    // Keep running is the safe default and gets focus first (TASK-07).
    setTimeout(() => document.getElementById('task-stop-keep')?.focus(), 0);
  }
  askStopSelected(): void {
    const detail = this.store.selected();
    if (detail && this.store.commandState() !== 'unknown') this.askStop(detail);
  }
  closeStop(): void { if (!this.stopping()) { this.stopTarget.set(null); this.stopRefused.set(false); } }

  async confirmStop(): Promise<void> {
    const target = this.stopTarget();
    if (!target || this.stopping()) return;
    this.stopping.set(true); this.stopRefused.set(false);
    let outcome: 'done' | 'waiting' | 'refused' | 'unknown' | 'signed-out' | 'busy';
    try {
      if (this.store.selected()?.id === target.id) {
        await this.store.cancel();
        const state = this.store.commandState();
        outcome = this.store.signedOut() ? 'signed-out' : state === 'rejected' ? 'refused' : state === 'unknown' ? 'unknown' : state === 'accepted' ? 'waiting' : 'done';
      } else {
        const result = await this.store.runTaskCommand('cancel', target);
        outcome = result === 'accepted' ? 'waiting' : result === 'rejected' ? 'refused' : result === 'signed-out' ? 'signed-out' : result === 'busy' ? 'busy' : 'unknown';
        if (outcome === 'unknown') this.setNotice(target.id, { title: "We're not sure the task stopped", text: 'Refresh to check before trying again.', refresh: true });
      }
    } finally {
      this.stopping.set(false);
    }
    if (outcome === 'refused') { this.stopRefused.set(true); return; }
    this.stopTarget.set(null);
    if (outcome === 'done' || outcome === 'waiting') {
      this.setNotice(target.id, null);
      this.toasts.show({ message: outcome === 'done' ? 'Task stopped.' : 'Stopping the task. This can take a moment.' });
    }
  }

  async retryRow(row: TaskRow): Promise<void> {
    if (row.blocked || row.pending) return;
    this.setNotice(row.task.id, null);
    const outcome = await this.store.runTaskCommand('retry', row.task);
    if (outcome === 'accepted') {
      const id = row.task.id;
      this.toasts.show({ message: `Trying again: ${row.title}.`, actionLabel: 'See task', action: () => this.open(id) });
    } else if (outcome === 'rejected') {
      this.setNotice(row.task.id, { title: "Couldn't try again", text: "Aura can't repeat this task. Start it again from where it began.", refresh: false });
    } else if (outcome === 'unknown') {
      this.setNotice(row.task.id, { title: "We're not sure it started again", text: 'Refresh to check before trying again.', refresh: true });
    }
  }

  refreshRow(row: TaskRow): void { this.setNotice(row.task.id, null); void this.store.loadTasks(); }

  menuAction(row: TaskRow, item: TaskRowMenuItem): void {
    if (item.action === 'stop') { if (!row.blocked) this.askStop(row.task); }
    else if (item.action === 'retry') void this.retryRow(row);
    else if (item.commands) void this.router.navigate([...item.commands]);
  }

  signIn(): void {
    if (typeof window === 'undefined') return;
    window.location.assign(tasksLoginHref(`${window.location.pathname}${window.location.search}`));
  }

  rowDomId(id: string): string { return `task-row-${id}`; }

  // Kept for the earlier Task Center story and callers; the redesign uses the presentation helpers.
  label(source: string): string { return taskSourceLabel(source as TaskSourceKind); }
  sourceRoute(detail: Parameters<typeof resolveTaskSource>[0]): ReturnType<typeof resolveTaskSource> { return resolveTaskSource(detail); }
  sourceExplanation(detail: Parameters<typeof taskSourceDetailExplanation>[0]): string { return taskSourceDetailExplanation(detail); }

  private titleOf(task: TaskLike): string { return this.store.taskLabels().get(task.id) ?? taskTitle(task); }

  private toRow(task: DurableTaskSummary, label: string | null, pending: boolean, notice: TaskRowNotice | null): TaskRow {
    const group = taskStatusGroup(task.status);
    const failure = task.status === 'failed' ? taskFailure(task) : null;
    const destinations = taskDestinations(task);
    const canStop = group === 'running' && task.capabilities.canCancel;
    const canRetry = task.status === 'failed' && task.capabilities.canRetry;
    const menu: TaskRowMenuItem[] = [];
    if (task.status === 'waiting') menu.push({ label: 'Review in Needs you', icon: 'inbox', action: 'link', commands: ['/approvals'] });
    if (failure?.fix?.kind === 'upload') menu.push({ label: 'Upload a new copy', icon: 'upload', action: 'link', commands: ['/documents'] });
    if (destinations.open) menu.push(linkItem(destinations.open));
    if (canStop) menu.push({ label: 'Stop task…', icon: 'stop', action: 'stop' });
    if (canRetry) menu.push({ label: 'Try again', icon: 'refresh', action: 'retry' });
    return {
      task, title: label ?? taskTitle(task), kind: taskKindLabel(task.sourceKind), line: taskLine(task), failed: task.status === 'failed',
      icon: taskKindIcon(task.sourceKind), tile: taskKindTone(task.sourceKind), pill: taskPill(task.status),
      progress: group === 'running' && task.progress !== null ? Math.round(Math.min(1, Math.max(0, task.progress)) * 100) : null,
      canStop, canRetry, retryVariant: failure && !failure.fix && failure.retryHelps ? 'secondary' : 'ghost', pending, blocked: notice?.refresh === true, menu, notice,
    };
  }

  private setNotice(id: string, notice: TaskRowNotice | null): void {
    const next = new Map(this.rowNotices());
    if (notice) next.set(id, notice); else next.delete(id);
    this.rowNotices.set(next);
  }

  private navigateList(change: { status?: TaskStatusGroup | null; source?: TaskSourceKind | null; updatedFrom?: string | null; updatedTo?: string | null }): void {
    const filters = this.filters();
    const merged = {
      status: change.status !== undefined ? change.status : this.group(),
      source: change.source !== undefined ? change.source : filters.source,
      updatedFrom: change.updatedFrom !== undefined ? change.updatedFrom : filters.from,
      updatedTo: change.updatedTo !== undefined ? change.updatedTo : filters.to,
    };
    const queryParams: Params = {};
    for (const [key, value] of Object.entries(merged)) if (value) queryParams[key] = value;
    void this.router.navigate(['/tasks'], { queryParams });
  }

  private applyQuery(query: { status: string | null; source: string | null; updatedFrom: string | null; updatedTo: string | null }): void {
    const group = parseTaskStatusGroup(query.status);
    const source = parseTaskSourceKind(query.source);
    const from = parseTaskDay(query.updatedFrom);
    let to = parseTaskDay(query.updatedTo);
    if (taskDateRangeError(from, to)) to = null;
    this.filters.set({ source, from, to });
    this.store.statusGroup.set(group);
    this.store.sourceFilter.set(source);
    this.store.updatedFrom.set(from ? taskDayStart(from) : null);
    this.store.updatedTo.set(to ? taskDayEnd(to) : null);
    if (this.store.loadedListKey() !== this.store.listKey()) void this.store.loadTasks();
    else this.restoreRowFocus();
  }

  private applyTaskId(id: string | null): void {
    this.selectedId.set(id);
    if (id) {
      this.stopTarget.set(null);
      void this.store.loadDetail(id).then(() => this.focusDrawerHeading());
    } else if (this.store.selected() || this.store.detailMissing() || this.store.detailError()) {
      this.store.clearSelection();
    }
  }

  /** After loading, focus moves to the drawer heading (or the not-found heading). */
  private focusDrawerHeading(attempt = 0): void {
    setTimeout(() => {
      if (!this.selectedId()) return;
      const heading = document.getElementById(this.store.detailMissing() ? 'task-not-found-heading' : 'task-detail-heading');
      if (heading && heading.isConnected) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        heading.focus();
        return;
      }
      if (attempt < 5) this.focusDrawerHeading(attempt + 1);
    }, attempt === 0 ? 0 : 16);
  }

  private restoreRowFocus(): void {
    const id = returnFocusTaskId;
    if (!id || this.selectedId()) return;
    returnFocusTaskId = null;
    setTimeout(() => document.getElementById(this.rowDomId(id))?.focus(), 0);
  }
}

function linkItem(link: TaskLink): TaskRowMenuItem {
  return { label: link.label, icon: 'chevron-right', action: 'link', commands: link.commands };
}

