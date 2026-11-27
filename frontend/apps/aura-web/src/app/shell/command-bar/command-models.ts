import type { AuraIconName } from '@aura/shared/ui';

/** The searchable areas, in the order the command bar shows them. */
export type CommandResultGroupId = 'chats' | 'files' | 'made' | 'memories';

/** Where the search service is: nothing to search, a fan-out in flight, or every group settled. */
export type CommandSearchState = 'idle' | 'searching' | 'ready';

/** One search result the command bar can open with `router.navigate(route, { queryParams })`. */
export interface CommandResultItem {
  id: string;
  groupId: CommandResultGroupId;
  title: string;
  subtitle?: string;
  icon: AuraIconName;
  route: string[] | string;
  queryParams?: Record<string, string>;
}

/** One section of search results. At most `COMMAND_GROUP_LIMIT` items; `hasMore` says the area has more matches. */
export interface CommandResultGroup {
  id: CommandResultGroupId;
  label: string;
  status: 'loading' | 'ready' | 'error';
  items: CommandResultItem[];
  hasMore: boolean;
  /** Plain-English reason shown with an error ("Sign in again to search"). Only set when status is 'error'. */
  message?: string;
  /** False when Try again can't help (signed out, or no access); the error row is then plain text. Default true. */
  retryable?: boolean;
  /** Search this group again with the current query. */
  retry(): void;
}

/** Most results shown per group. */
export const COMMAND_GROUP_LIMIT = 5;
/** Shortest query that starts a search. */
export const COMMAND_MIN_QUERY = 2;
/** Wait after the last keystroke before searching. */
export const COMMAND_DEBOUNCE_MS = 250;
