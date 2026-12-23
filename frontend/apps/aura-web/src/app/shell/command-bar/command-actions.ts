import type { AuraIconName } from '@aura/shared/ui';

/** Which command-bar section an action belongs to: "Go to" pages or quick "Actions". */
export type CommandActionSection = 'go' | 'action';

/** A fixed command-bar entry: a page to go to or a quick action. */
export interface CommandAction {
  id: string;
  label: string;
  keywords: string[];
  icon: AuraIconName;
  route: string[] | string;
  queryParams?: Record<string, string>;
  section: CommandActionSection;
  /**
   * Set when the entry runs a shell command instead of only navigating. 'new-chat' asks the shell to start a
   * fresh chat (the same path as its New chat button), because navigating to /conversation would reopen the draft.
   */
  run?: 'new-chat';
}

const go = (id: string, label: string, route: string, icon: AuraIconName, keywords: string[], queryParams?: Record<string, string>): CommandAction =>
  ({ id: `go-${id}`, label, route, icon, keywords, section: 'go', ...(queryParams ? { queryParams } : {}) });

const action = (id: string, label: string, route: string, icon: AuraIconName, keywords: string[], queryParams?: Record<string, string>): CommandAction =>
  ({ id: `action-${id}`, label, route, icon, keywords, section: 'action', ...(queryParams ? { queryParams } : {}) });

/** "Go to" every page, then the quick actions (which never repeat a page). Order is the order shown with an empty query. */
export const COMMAND_ACTIONS: readonly CommandAction[] = [
  go('today', 'Today', '/today', 'sun', ['home', 'start', 'agenda', 'day']),
  go('chats', 'Chats', '/conversation', 'message-circle', ['conversations', 'history', 'messages', 'all chats'], { view: 'all' }),
  go('files', 'Files', '/documents', 'file-text', ['documents', 'library', 'uploads', 'pdf']),
  go('research', 'Research', '/research', 'book-open', ['library', 'search the web', 'investigate']),
  go('made', 'Made by Aura', '/artifacts', 'sparkles', ['artifacts', 'library', 'created', 'outputs']),
  go('reminders', 'Reminders', '/reminders', 'bell', ['automations', 'remind', 'alarm']),
  go('briefings', 'Briefings', '/briefings', 'calendar', ['automations', 'summary', 'digest', 'schedule']),
  go('workflows', 'Workflows', '/workflows', 'workflow', ['automations', 'steps', 'flows']),
  go('assistants', 'Assistants', '/agents', 'bot', ['agents', 'helpers']),
  go('personalities', 'Personalities', '/personas', 'users', ['personas', 'assistants', 'voice', 'tone']),
  go('memory', 'Memory', '/memory', 'brain', ['assistants', 'remember', 'facts']),
  go('needs-you', 'Needs you', '/approvals', 'shield-check', ['inbox', 'approvals', 'waiting for your ok', 'approve']),
  go('updates', 'Updates', '/notifications', 'inbox', ['inbox', 'notifications', 'alerts']),
  go('tasks', 'Tasks', '/tasks', 'list-checks', ['inbox', 'background', 'jobs', 'running']),
  go('settings', 'Settings', '/settings', 'settings', ['appearance', 'theme', 'preferences']),
  go('connections', 'Connections', '/integrations', 'external-link', ['settings', 'integrations', 'calendar', 'accounts']),
  go('advanced', 'Advanced settings', '/settings/advanced', 'sliders', ['settings', 'advanced', 'developer']),
  { ...action('new-chat', 'New chat', '/conversation', 'plus', ['start', 'ask', 'conversation', 'message', 'new conversation']), run: 'new-chat' },
  // The Reminders page opens its composer for `?new=1` and then drops the parameter.
  action('new-reminder', 'New reminder', '/reminders', 'bell', ['remind me', 'create', 'add', 'alarm'], { new: '1' }),
  // The Files page has no route parameter for its file picker (a browser picker needs a click), so this opens Files.
  action('upload', 'Upload a file', '/documents', 'upload', ['add', 'file', 'document', 'pdf', 'import']),
];

/** Lower-cased, accent-free text for matching. */
export function normalizeCommandText(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * Actions whose label or keywords contain every word of the query, best first:
 * label starts with the query, then a label word starts with it, then any other match.
 * An empty query returns every action in its default order.
 */
export function filterActions(query: string, actions: readonly CommandAction[] = COMMAND_ACTIONS): CommandAction[] {
  const needle = normalizeCommandText(query);
  if (!needle) return [...actions];
  const words = needle.split(/\s+/).filter(Boolean);
  const scored: { entry: CommandAction; score: number; order: number }[] = [];
  actions.forEach((entry, order) => {
    const label = normalizeCommandText(entry.label);
    const haystack = [label, ...entry.keywords.map(normalizeCommandText)].join(' ');
    if (!words.every((word) => haystack.includes(word))) return;
    const score = label.startsWith(needle) ? 0 : label.split(/\s+/).some((part) => part.startsWith(words[0])) ? 1 : 2;
    scored.push({ entry, score, order });
  });
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).map(({ entry }) => entry);
}

/** One piece of a title, marked when it matches the query. */
export interface HighlightPart { text: string; match: boolean; }

/**
 * Splits `text` into parts so the matched words can be wrapped in `<mark>`.
 * The parts are plain text: the template interpolates them, so nothing is rendered as HTML.
 */
export function highlightParts(text: string, query: string): HighlightPart[] {
  const words = query.trim().split(/\s+/).filter((word) => word.length > 0);
  if (!text || words.length === 0) return [{ text, match: false }];
  const lower = text.toLowerCase();
  const marked = new Array<boolean>(text.length).fill(false);
  for (const word of words) {
    const needle = word.toLowerCase();
    let from = 0;
    for (let at = lower.indexOf(needle, from); at !== -1; at = lower.indexOf(needle, from)) {
      marked.fill(true, at, at + needle.length);
      from = at + needle.length;
    }
  }
  const parts: HighlightPart[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const last = parts[parts.length - 1];
    if (last && last.match === marked[i]) last.text += text[i];
    else parts.push({ text: text[i], match: marked[i] });
  }
  return parts;
}
