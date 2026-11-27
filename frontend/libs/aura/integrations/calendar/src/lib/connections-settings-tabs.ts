import type { AuraTab } from '@aura/shared/ui';

/**
 * Settings hub tab strip as shown on /integrations and /integrations/calendar (Settings ›
 * Connections). The app owns `SETTINGS_TABS`, which a library can't import, so the same three
 * route tabs are declared here (labels and routes per the redesign contract).
 */
export const CONNECTIONS_SETTINGS_TITLE = 'Settings';
export const CONNECTIONS_SETTINGS_DESCRIPTION = 'How Aura looks, what it can read, and options for experts.';
export const CONNECTIONS_SETTINGS_TABS_LABEL = 'Settings sections';
export const CONNECTIONS_SETTINGS_TABS: ReadonlyArray<AuraTab> = [
  { id: 'appearance', label: 'Appearance', route: '/settings', exact: true },
  { id: 'connections', label: 'Connections', route: '/integrations' },
  { id: 'advanced', label: 'Advanced', route: '/settings/advanced' },
];
