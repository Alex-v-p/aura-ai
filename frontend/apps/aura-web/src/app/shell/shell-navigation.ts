import type { AuraIconName } from '@aura/shared/ui';

/** One sidebar destination. `routes` are the URL prefixes that make it current. */
export interface ShellDestination {
  readonly id: 'today' | 'chats' | 'library' | 'automations' | 'assistants' | 'inbox' | 'settings';
  readonly label: string;
  readonly icon: AuraIconName;
  /** Tabs in this hub, in order; the first is the default landing tab. */
  readonly routes: ReadonlyArray<string>;
  /** Remember the last tab visited in this hub and open it again from the sidebar. */
  readonly remembersTab?: boolean;
}

/** Settings sits in the sidebar footer; Connections (/integrations) is one of its tabs. */
export const SETTINGS_DESTINATION: ShellDestination = { id: 'settings', label: 'Settings', icon: 'settings', routes: ['/settings', '/integrations'] };

/** Hub-and-spaces navigation (docs/redesign/design-summary.md section 2). URLs are unchanged. */
export const SHELL_DESTINATIONS: ReadonlyArray<ShellDestination> = [
  { id: 'today', label: 'Today', icon: 'sun', routes: ['/today'] },
  { id: 'chats', label: 'Chats', icon: 'message-circle', routes: ['/conversation'] },
  { id: 'library', label: 'Library', icon: 'book-open', routes: ['/documents', '/research', '/artifacts'], remembersTab: true },
  { id: 'automations', label: 'Automations', icon: 'workflow', routes: ['/reminders', '/briefings', '/workflows'], remembersTab: true },
  { id: 'assistants', label: 'Assistants', icon: 'bot', routes: ['/agents', '/personas', '/memory'], remembersTab: true },
  { id: 'inbox', label: 'Inbox', icon: 'inbox', routes: ['/approvals', '/notifications', '/tasks'] },
  SETTINGS_DESTINATION,
];

export const RECENT_CHAT_LIMIT = 5;
const TAB_MEMORY_KEY = 'aura-nav-last-tab';

function pathOf(url: string): string { return url.split(/[?#]/)[0] || '/'; }

function matches(path: string, route: string): boolean { return path === route || path.startsWith(`${route}/`); }

/** The destination a URL belongs to, or null (unknown routes redirect to Today). */
export function destinationForUrl(url: string): ShellDestination | null {
  const path = pathOf(url);
  return SHELL_DESTINATIONS.find((destination) => destination.routes.some((route) => matches(path, route))) ?? null;
}

/** The hub tab (first-level route) a URL belongs to, e.g. '/research/abc' -> '/research'. */
export function hubTabForUrl(url: string): string | null {
  const path = pathOf(url);
  return destinationForUrl(path)?.routes.find((route) => matches(path, route)) ?? null;
}

export function readRememberedTabs(): Record<string, string> {
  try {
    const raw = globalThis.sessionStorage?.getItem(TAB_MEMORY_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function writeRememberedTabs(tabs: Record<string, string>): void {
  try { globalThis.sessionStorage?.setItem(TAB_MEMORY_KEY, JSON.stringify(tabs)); } catch { /* storage blocked: memory only */ }
}

/** First letter for the avatar. */
export function initialOf(name: string): string { return (name.trim()[0] ?? 'A').toUpperCase(); }
