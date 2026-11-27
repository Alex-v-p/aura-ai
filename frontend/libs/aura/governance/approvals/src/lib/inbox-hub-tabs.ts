import { Injectable, computed, inject, signal, type Signal } from '@angular/core';
import type { AuraTab } from '@aura/shared/ui';
import { ApprovalStore } from './approval-store';

/** Accessible name of the Inbox hub tab strip (Needs you · Updates · Tasks). */
export const INBOX_TABS_LABEL = 'Inbox sections';
export const INBOX_TITLE = 'Inbox';
export const INBOX_DESCRIPTION = "What's waiting for your OK, and what Aura has been up to.";
export const INBOX_TASKS_HINT = 'Work Aura is doing in the background';

/**
 * The Inbox hub tab strip, shared by /approvals, /notifications and /tasks.
 *
 * Needs you counts pending approvals (from ApprovalStore). Updates counts unread updates; the
 * notifications library connects that count through `connectUnreadCount`, so this library never
 * imports notifications (that would be a dependency cycle). A count that is unknown, still loading
 * or zero shows no number (coverage INBOX-01: "count unavailable -> tab shows no number").
 */
@Injectable({ providedIn: 'root' })
export class InboxHubTabs {
  private readonly approvals = inject(ApprovalStore);
  private readonly unreadSource = signal<Signal<number | null> | null>(null);

  /** Pending approvals, or null while unknown or only partly loaded (more pages exist). */
  readonly pendingCount = computed<number | null>(() => (this.approvals.pendingCountExact() ? this.approvals.pendingCount() : null));
  /** Unread updates, or null while unknown. */
  readonly unreadCount = computed<number | null>(() => this.unreadSource()?.() ?? null);

  readonly tabs = computed<readonly AuraTab[]>(() => [
    withCount({ id: 'approvals', label: 'Needs you', route: '/approvals' }, this.pendingCount()),
    withCount({ id: 'notifications', label: 'Updates', route: '/notifications' }, this.unreadCount()),
    { id: 'tasks', label: 'Tasks', route: '/tasks', hint: INBOX_TASKS_HINT },
  ]);

  /** Called once by the notifications library with its unread-count signal. */
  connectUnreadCount(source: Signal<number | null>): void {
    this.unreadSource.set(source);
  }
}

function withCount(tab: AuraTab, count: number | null): AuraTab {
  return count !== null && count > 0 ? { ...tab, count } : tab;
}
