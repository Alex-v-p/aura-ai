import { describe, expect, it } from 'vitest';
import { dateGroupFor, formatChatTime, groupChats, type ChatListItem } from './chat-list-groups';

const now = new Date(2026, 10, 26, 12, 0, 0).getTime();
const hours = (h: number) => now - h * 60 * 60 * 1000;
const days = (d: number) => now - d * 24 * 60 * 60 * 1000;
const item = (id: string, updatedAt: number, extra: Partial<ChatListItem> = {}): ChatListItem => ({
  id, title: id, updatedAt, pinned: false, pinnedAt: null, archived: false, ...extra,
});

describe('chat list grouping', () => {
  it('puts chats in Today, Last 7 days and Older by latest activity', () => {
    expect(dateGroupFor(hours(2), now)).toBe('today');
    expect(dateGroupFor(days(3), now)).toBe('week');
    expect(dateGroupFor(days(10), now)).toBe('older');
    expect(dateGroupFor(now + 5000, now)).toBe('today');
  });

  it('lists pinned chats first, newest pin first, and drops empty groups', () => {
    const groups = groupChats([
      item('old', days(20)),
      item('pin-a', days(30), { pinned: true, pinnedAt: '2026-11-01T10:00:00Z' }),
      item('today-1', hours(1)),
      item('pin-b', hours(3), { pinned: true, pinnedAt: '2026-11-20T10:00:00Z' }),
      item('today-2', hours(0.5)),
    ], now);
    expect(groups.map((group) => group.label)).toEqual(['Pinned', 'Today', 'Older']);
    expect(groups[0].items.map((row) => row.id)).toEqual(['pin-b', 'pin-a']);
    expect(groups[1].items.map((row) => row.id)).toEqual(['today-2', 'today-1']);
  });

  it('never puts an archived chat in Pinned', () => {
    const groups = groupChats([item('archived-pin', days(2), { pinned: true, archived: true })], now);
    expect(groups.map((group) => group.id)).toEqual(['week']);
  });
});

describe('formatChatTime', () => {
  it('uses friendly relative words for recent activity', () => {
    expect(formatChatTime(now - 10_000, now)).toBe('Just now');
    expect(formatChatTime(now - 2 * 60_000, now)).toBe('2 minutes ago');
    expect(formatChatTime(now - 60_000, now)).toBe('1 minute ago');
  });

  it('shows a time today, a weekday this week and a date after that', () => {
    expect(formatChatTime(hours(3), now)).toBe('09:00');
    expect(formatChatTime(hours(3), now, true)).toBe('today 09:00');
    expect(formatChatTime(days(2), now)).toBe('Tuesday');
    expect(formatChatTime(new Date(2026, 9, 12, 9).getTime(), now)).toBe('12 Oct');
    expect(formatChatTime(new Date(2025, 9, 12, 9).getTime(), now)).toBe('12 Oct 2025');
    expect(formatChatTime(0, now)).toBe('');
  });
});
