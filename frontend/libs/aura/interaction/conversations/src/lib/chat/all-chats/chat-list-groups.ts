/** Pure helpers for the All chats list: grouping by Pinned / Today / Last 7 days / Older and friendly times. */

export type ChatListGroupId = 'pinned' | 'today' | 'week' | 'older';

export interface ChatListItem {
  readonly id: string;
  readonly title: string;
  /** Latest activity, epoch milliseconds. */
  readonly updatedAt: number;
  readonly pinned: boolean;
  readonly pinnedAt: string | null;
  readonly archived: boolean;
}

export interface ChatListGroup<T extends ChatListItem> {
  readonly id: ChatListGroupId;
  readonly label: string;
  readonly items: ReadonlyArray<T>;
}

const GROUP_LABELS: Readonly<Record<ChatListGroupId, string>> = {
  pinned: 'Pinned',
  today: 'Today',
  week: 'Last 7 days',
  older: 'Older',
};

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Which date group a chat's latest activity falls in. Future times (clock skew) count as today. */
export function dateGroupFor(updatedAt: number, now: number): Exclude<ChatListGroupId, 'pinned'> {
  const today = startOfDay(now);
  if (!Number.isFinite(updatedAt) || updatedAt >= today) return 'today';
  if (updatedAt >= today - 6 * DAY_MS) return 'week';
  return 'older';
}

function pinnedTime(item: ChatListItem): number {
  const parsed = item.pinnedAt ? Date.parse(item.pinnedAt) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Pinned (active) chats first, newest pin first; the rest by latest activity in Today, Last 7 days
 * and Older. Archived chats never sit in Pinned. Empty groups are left out.
 */
export function groupChats<T extends ChatListItem>(items: ReadonlyArray<T>, now: number): ReadonlyArray<ChatListGroup<T>> {
  const buckets: Record<ChatListGroupId, T[]> = { pinned: [], today: [], week: [], older: [] };
  for (const item of items) {
    if (item.pinned && !item.archived) buckets.pinned.push(item);
    else buckets[dateGroupFor(item.updatedAt, now)].push(item);
  }
  buckets.pinned.sort((left, right) => pinnedTime(right) - pinnedTime(left));
  for (const id of ['today', 'week', 'older'] as const) buckets[id].sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0));
  return (['pinned', 'today', 'week', 'older'] as const)
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({ id, label: GROUP_LABELS[id], items: buckets[id] }));
}

/**
 * "Just now", "2 minutes ago", "09:40" (today), "Monday" (last 7 days), "12 Oct", "12 Oct 2025".
 * With `withDay`, a time from today reads "today 10:14" (used in Pinned, where rows aren't grouped by date).
 */
export function formatChatTime(updatedAt: number, now: number, withDay = false): string {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return '';
  const diff = now - updatedAt;
  if (diff < 60_000 && diff > -60_000) return 'Just now';
  if (diff > 0 && diff < 60 * 60_000) {
    const minutes = Math.floor(diff / 60_000);
    return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  }
  const date = new Date(updatedAt);
  const group = dateGroupFor(updatedAt, now);
  if (group === 'today') {
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    return withDay ? `today ${time}` : time;
  }
  if (group === 'week') return date.toLocaleDateString('en-GB', { weekday: 'long' });
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The rename field allows 255 characters and shows a counter from 200. */
export const CHAT_TITLE_MAX = 255;
export const CHAT_TITLE_COUNTER_FROM = 200;
