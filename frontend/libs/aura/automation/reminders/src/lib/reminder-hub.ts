import type { AuraTab } from '@aura/shared/ui';

/** Hub tab strip shown in every Automations page header (libs cannot import each other). */
export const AUTOMATIONS_HUB_TABS: ReadonlyArray<AuraTab> = [
  { id: 'reminders', label: 'Reminders', route: '/reminders' },
  { id: 'briefings', label: 'Briefings', route: '/briefings' },
  { id: 'workflows', label: 'Workflows', route: '/workflows' },
];

export const AUTOMATIONS_TITLE = 'Automations';
export const AUTOMATIONS_DESCRIPTION = 'Things Aura does for you on its own.';

/** Query parameter FR-B's drawer and series view read to open a dialog straight away. */
export type ReminderRouteAction = 'edit' | 'delete';
export type ReminderSeriesRouteAction = 'skip' | 'edit' | 'stop';

/** Sends the browser to Aura sign-in and back to the current page. */
export function signInAgain(): void {
  if (typeof window === 'undefined') return;
  const returnTo = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`);
}

/**
 * A load that failed with this status shows the "We can't find this reminder" state: 404, and 422,
 * which the API returns for a malformed id in the link (e.g. /reminders/not-a-real-id).
 */
export function isNotFoundStatus(status: number | null): boolean { return status === 404 || status === 422; }
