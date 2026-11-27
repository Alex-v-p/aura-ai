import type { ObservatoryViewState } from '../../observatory-models';
import { formatClockTime, formatRelativeTime } from '../../ui/obs-format';

export type ObsConnectionKind = 'working' | 'connecting' | 'stale' | 'disconnected' | 'unavailable';
export type ObsConnectionTone = 'success' | 'info' | 'warning' | 'danger';

/** Header connection badge (OBS-H-02, board W2ObsHStatesShell). Never green on old numbers. */
export interface ObsConnectionStatus {
  readonly kind: ObsConnectionKind;
  /** Full words (desktop, screen readers). */
  readonly label: string;
  /** One word shown next to the dot on phones. */
  readonly short: string;
  readonly tone: ObsConnectionTone;
  readonly tooltip: string;
  /** Desktop shows a Reconnect button next to the badge (phones use the page banner). */
  readonly canReconnect: boolean;
}

export interface ObsConnectionInput {
  readonly snapshotState: ObservatoryViewState;
  readonly liveDisconnected: boolean;
  /** The owner pressed Reconnect and live updates have not come back yet. */
  readonly reconnecting: boolean;
  readonly lastUpdatedAt: string | null;
  readonly now?: number;
}

export function obsConnectionStatus(input: ObsConnectionInput): ObsConnectionStatus {
  const last = input.lastUpdatedAt ? `Last update ${formatClockTime(input.lastUpdatedAt, input.now)}` : 'Never updated';
  const disconnected = input.snapshotState === 'disconnected' || input.liveDisconnected;
  if (input.reconnecting && disconnected) {
    return { kind: 'connecting', label: 'Connecting…', short: 'Connecting', tone: 'info', tooltip: 'Restarting live updates', canReconnect: false };
  }
  if (input.snapshotState === 'error') {
    return { kind: 'unavailable', label: "Can't check right now", short: "Can't check", tone: 'danger', tooltip: last, canReconnect: false };
  }
  if (disconnected) {
    return { kind: 'disconnected', label: 'Disconnected', short: 'Offline', tone: 'danger', tooltip: `Live updates stopped. ${last}`, canReconnect: true };
  }
  if (input.snapshotState === 'stale') {
    return { kind: 'stale', label: 'Numbers are old', short: 'Old numbers', tone: 'warning', tooltip: last, canReconnect: false };
  }
  if (input.snapshotState === 'loading') {
    return { kind: 'connecting', label: 'Connecting…', short: 'Connecting', tone: 'info', tooltip: 'Checking for the first numbers', canReconnect: false };
  }
  return { kind: 'working', label: 'Working', short: 'Working', tone: 'success', tooltip: 'Live updates are on', canReconnect: false };
}

export interface ObsUpdatedInput {
  readonly kind: ObsConnectionKind;
  readonly refreshing: boolean;
  readonly lastUpdatedAt: string | null;
  readonly now?: number;
}

/** The "Updated x ago" text next to Refresh (OBS-H-01). */
export function obsUpdatedText(input: ObsUpdatedInput): string {
  if (input.refreshing && input.lastUpdatedAt) return 'Updating…';
  if (!input.lastUpdatedAt) return input.kind === 'connecting' || input.refreshing ? 'Checking…' : 'Never updated';
  if (input.kind !== 'working') return `Last update ${formatClockTime(input.lastUpdatedAt, input.now)}`;
  return `Updated ${formatRelativeTime(input.lastUpdatedAt, input.now)}`;
}

/** "99+" keeps the tab count to three characters; zero shows no count. */
export function obsCountText(count: number | null | undefined): string {
  if (!count || count < 0) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}
