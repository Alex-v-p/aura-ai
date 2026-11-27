import { describe, expect, it } from 'vitest';
import type { ObservatoryAuthState } from '../../observatory-models';
import { obsAuthCopy } from './auth-copy';
import { obsConnectionStatus, obsCountText, obsUpdatedText } from './connection-status';
import { OBS_MOVED_PAGES, oldTraceTarget, safeRunId } from './old-links';
import { OBS_SHELL_TABS, obsTabLabel } from './shell-tabs';

const NOW = Date.parse('2026-11-26T10:46:00Z');
const AT = '2026-11-26T10:12:00Z';

describe('sign-in state wording (OBS-H-04..10)', () => {
  const states: ObservatoryAuthState[] = ['checking', 'initial', 'explicit_logout', 'expired', 'callback_denied', 'callback_failed', 'logout_unconfirmed', 'identity_unavailable'];

  it('gives every state a title, a message and plain words', () => {
    for (const state of states) {
      const copy = obsAuthCopy(state);
      expect(copy.title.length).toBeGreaterThan(5);
      expect(copy.message.length).toBeGreaterThan(5);
      expect(`${copy.title} ${copy.message}`).not.toMatch(/oidc|callback|csrf|metadata|identity_unavailable/i);
    }
  });

  it('uses the board wording and actions', () => {
    expect(obsAuthCopy('initial').title).toBe('Sign in to the Observatory');
    expect(obsAuthCopy('initial').primary).toEqual({ action: 'login', label: 'Sign in as owner' });
    expect(obsAuthCopy('explicit_logout').title).toBe("You're signed out of the Observatory");
    expect(obsAuthCopy('explicit_logout').announcement).toBe('You are signed out of the Observatory.');
    expect(obsAuthCopy('expired').title).toBe('Your session expired');
    expect(obsAuthCopy('callback_failed').primary?.label).toBe('Try owner sign-in again');
    expect(obsAuthCopy('checking').primary).toBeNull();
  });

  it('offers the owner account and sign-out when the wrong account signed in, without a retry loop', () => {
    const copy = obsAuthCopy('callback_denied');
    expect(copy.title).toBe("This account can't open the Observatory");
    expect(copy.namesAccount).toBe(true);
    expect(copy.primary).toEqual({ action: 'login', label: 'Use the owner account' });
    expect(copy.secondary?.action).toBe('sign-out');
  });

  it('keeps the retry actions for sign-out and the identity service', () => {
    expect(obsAuthCopy('logout_unconfirmed').primary).toMatchObject({ action: 'retry-logout', label: 'Try sign-out again', busyLabel: 'Signing out…' });
    expect(obsAuthCopy('logout_unconfirmed').secondary?.action).toBe('login');
    expect(obsAuthCopy('identity_unavailable').primary).toMatchObject({ action: 'retry-session', label: 'Check session again' });
    expect(obsAuthCopy('identity_unavailable').secondary?.action).toBe('login');
  });
});

describe('connection badge (OBS-H-02)', () => {
  const base = { liveDisconnected: false, reconnecting: false, lastUpdatedAt: AT, now: NOW };

  it('is Working only on fresh, live numbers', () => {
    expect(obsConnectionStatus({ ...base, snapshotState: 'ready' })).toMatchObject({ kind: 'working', label: 'Working', tone: 'success', tooltip: 'Live updates are on' });
    expect(obsConnectionStatus({ ...base, snapshotState: 'empty' }).kind).toBe('working');
  });

  it('never shows green on old or missing numbers', () => {
    expect(obsConnectionStatus({ ...base, snapshotState: 'loading' })).toMatchObject({ kind: 'connecting', short: 'Connecting', tone: 'info' });
    expect(obsConnectionStatus({ ...base, snapshotState: 'stale' })).toMatchObject({ kind: 'stale', label: 'Numbers are old', short: 'Old numbers', tone: 'warning' });
    expect(obsConnectionStatus({ ...base, snapshotState: 'disconnected' })).toMatchObject({ kind: 'disconnected', short: 'Offline', tone: 'danger', canReconnect: true });
    expect(obsConnectionStatus({ ...base, snapshotState: 'ready', liveDisconnected: true }).kind).toBe('disconnected');
    expect(obsConnectionStatus({ ...base, snapshotState: 'error' })).toMatchObject({ kind: 'unavailable', label: "Can't check right now", short: "Can't check" });
  });

  it('shows Connecting while a reconnect runs', () => {
    expect(obsConnectionStatus({ ...base, snapshotState: 'disconnected', reconnecting: true })).toMatchObject({ kind: 'connecting', canReconnect: false });
  });

  it('puts the last update time in the tooltip of a non-working badge', () => {
    expect(obsConnectionStatus({ ...base, snapshotState: 'stale' }).tooltip).toMatch(/^Last update \d\d:\d\d$/);
    expect(obsConnectionStatus({ ...base, lastUpdatedAt: null, snapshotState: 'error' }).tooltip).toBe('Never updated');
  });
});

describe('"Updated" text and counts (OBS-H-01)', () => {
  it('says Checking… before the first numbers and Updating… during Refresh', () => {
    expect(obsUpdatedText({ kind: 'connecting', refreshing: false, lastUpdatedAt: null, now: NOW })).toBe('Checking…');
    expect(obsUpdatedText({ kind: 'working', refreshing: true, lastUpdatedAt: AT, now: NOW })).toBe('Updating…');
  });

  it('says how long ago when working, and the clock time otherwise', () => {
    expect(obsUpdatedText({ kind: 'working', refreshing: false, lastUpdatedAt: AT, now: NOW })).toBe('Updated 34 min ago');
    expect(obsUpdatedText({ kind: 'working', refreshing: false, lastUpdatedAt: new Date(NOW - 5_000).toISOString(), now: NOW })).toBe('Updated just now');
    expect(obsUpdatedText({ kind: 'disconnected', refreshing: false, lastUpdatedAt: AT, now: NOW })).toMatch(/^Last update \d\d:\d\d$/);
    expect(obsUpdatedText({ kind: 'unavailable', refreshing: false, lastUpdatedAt: null, now: NOW })).toBe('Never updated');
  });

  it('keeps the count to three characters and hides zero', () => {
    expect(obsCountText(0)).toBe('');
    expect(obsCountText(null)).toBe('');
    expect(obsCountText(3)).toBe('3');
    expect(obsCountText(99)).toBe('99');
    expect(obsCountText(240)).toBe('99+');
  });

  it('names the Problems count in words', () => {
    const problems = OBS_SHELL_TABS.find((tab) => tab.id === 'problems');
    expect(problems && obsTabLabel(problems, 3)).toBe('Problems, 3 failed today');
    expect(problems && obsTabLabel(problems, 0)).toBe('Problems');
    expect(OBS_SHELL_TABS.map((tab) => tab.route)).toEqual(['/health', '/problems', '/quality', '/more']);
  });
});

describe('old links (OBS-H-12, OBS-M-21)', () => {
  it('sends old trace links to the run steps, and bad ids to Problems', () => {
    expect(oldTraceTarget('run_7f3c9a2e')).toBe('/problems/run_7f3c9a2e/steps');
    expect(oldTraceTarget(undefined)).toBe('/problems');
    expect(oldTraceTarget('../etc')).toBe('/problems');
    expect(oldTraceTarget('a'.repeat(200))).toBe('/problems');
    expect(safeRunId(['x'])).toBeNull();
  });

  it('lists every old page with an in-app destination', () => {
    expect(OBS_MOVED_PAGES.map((page) => page.old)).toEqual(['Overview', 'Runs, Trace', 'Evaluations', 'Experiments', 'Components', 'Workflows', 'Analytics, Compare', 'Operations', 'Retention']);
    for (const page of OBS_MOVED_PAGES) for (const destination of page.destinations) expect(destination.route).toMatch(/^\/(health|problems|quality|more)(\/|$)/);
  });
});
