import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import type { AuraIconName } from '@aura/shared/ui';
import { AuraConversationApi, type ConversationApi } from '@aura/aura/interaction/conversations';
import { AuraDocumentsApi, DOCUMENT_API, type DocumentApi } from '@aura/aura/knowledge/documents';
import type { ArtifactsApi } from '@aura/aura/knowledge/artifacts';
import { AuraMemoryApi, MEMORY_API, type MemoryApi } from '@aura/aura/knowledge/memory';
import {
  COMMAND_DEBOUNCE_MS,
  COMMAND_GROUP_LIMIT,
  COMMAND_MIN_QUERY,
  type CommandResultGroup,
  type CommandResultGroupId,
  type CommandResultItem,
  type CommandSearchState,
} from './command-models';

/** What one area's search returns before capping: every match it saw and whether the area has more. */
interface GroupMatches {
  readonly items: CommandResultItem[];
  readonly more: boolean;
}

interface GroupSource {
  readonly id: CommandResultGroupId;
  readonly label: string;
  /** The error line shown in place of the group's results. */
  readonly failure: string;
  /** The error line for a 403 (SHELL-31): "You don't have access to search your …". */
  readonly forbidden: string;
  readonly run: (query: string, signal: AbortSignal) => Promise<GroupMatches>;
}

type GroupResult = Omit<CommandResultGroup, 'retry'>;

const SUBTITLE_MAX = 90;

/**
 * Searches chats, files, things Aura made and memories at once for the command bar.
 *
 * `search()` waits 250ms after the last call, needs 2+ characters and cancels the previous search.
 * Each group loads, fails and retries on its own. A 401 shows "Sign in again to search" and a 403 says the
 * user has no access (SHELL-31); neither can be retried. Chats, files and memories can't be cancelled
 * mid-request (their API methods take no AbortSignal), so their stale answers are dropped instead.
 * Made by Aura has no text search in the API, so it lists the 50 most recent and matches titles here.
 */
@Injectable({ providedIn: 'root' })
export class CommandSearchService {
  private readonly conversations: Pick<ConversationApi, 'listConversations'> = inject(AuraConversationApi);
  private readonly documents: Pick<DocumentApi, 'search'> =
    inject(DOCUMENT_API, { optional: true }) ?? inject(AuraDocumentsApi);
  private readonly injector = inject(Injector);
  /** The artifacts library is lazy-loaded with its route, so it is imported on first search, not up front. */
  private artifactsApi: Promise<Pick<ArtifactsApi, 'list'>> | null = null;
  private readonly memories: Pick<MemoryApi, 'listMemories'> =
    inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);

  private readonly sources: readonly GroupSource[] = [
    { id: 'chats', label: 'Chats', failure: "We couldn't search your chats.", forbidden: forbidden('chats'), run: (q) => this.searchChats(q) },
    { id: 'files', label: 'Files', failure: "We couldn't search your files.", forbidden: forbidden('files'), run: (q) => this.searchFiles(q) },
    { id: 'made', label: 'Made by Aura', failure: "We couldn't search what Aura made.", forbidden: forbidden('things Aura made'), run: (q, s) => this.searchMade(q, s) },
    { id: 'memories', label: 'Memories', failure: "We couldn't search your memories.", forbidden: forbidden('memories'), run: (q) => this.searchMemories(q) },
  ];

  private readonly results = signal<ReadonlyMap<CommandResultGroupId, GroupResult>>(new Map());
  private readonly pending = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private controller: AbortController | null = null;
  private activeQuery: string | null = null;
  private scheduledQuery: string | null = null;

  /** Every group in fixed order. */
  readonly groups = computed<CommandResultGroup[]>(() => {
    const results = this.results();
    const groups: CommandResultGroup[] = [];
    for (const source of this.sources) {
      const result = results.get(source.id);
      if (!result) continue;
      groups.push({ ...result, retry: () => this.retry(source.id) });
    }
    return groups;
  });

  readonly state = computed<CommandSearchState>(() => {
    if (this.pending()) return 'searching';
    const results = [...this.results().values()];
    if (results.length === 0) return 'idle';
    return results.some((r) => r.status === 'loading') ? 'searching' : 'ready';
  });

  search(query: string): void {
    const trimmed = query.trim();
    if (trimmed.length < COMMAND_MIN_QUERY) {
      this.clear();
      return;
    }
    if (trimmed === this.scheduledQuery || (this.timer === null && trimmed === this.activeQuery)) return;
    this.cancelTimer();
    this.scheduledQuery = trimmed;
    this.pending.set(true);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.scheduledQuery = null;
      this.pending.set(false);
      this.start(trimmed);
    }, COMMAND_DEBOUNCE_MS);
  }

  clear(): void {
    this.cancelTimer();
    this.controller?.abort();
    this.controller = null;
    this.activeQuery = null;
    this.results.set(new Map());
  }

  private start(query: string): void {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.activeQuery = query;
    const loading = new Map<CommandResultGroupId, GroupResult>();
    for (const source of this.sources) loading.set(source.id, loadingGroup(source));
    this.results.set(loading);
    for (const source of this.sources) void this.runGroup(source, query, controller);
  }

  private retry(id: CommandResultGroupId): void {
    const source = this.sources.find((s) => s.id === id);
    const controller = this.controller;
    const query = this.activeQuery;
    if (!source || !controller || controller.signal.aborted || query === null) return;
    this.setGroup(id, loadingGroup(source));
    void this.runGroup(source, query, controller);
  }

  private async runGroup(source: GroupSource, query: string, controller: AbortController): Promise<void> {
    let result: GroupResult;
    try {
      const matches = await source.run(query, controller.signal);
      result = {
        id: source.id,
        label: source.label,
        status: 'ready',
        items: matches.items.slice(0, COMMAND_GROUP_LIMIT),
        hasMore: matches.more || matches.items.length > COMMAND_GROUP_LIMIT,
      };
    } catch (error) {
      const status = errorStatus(error);
      const blocked = status === 401 || status === 403;
      result = {
        id: source.id,
        label: source.label,
        status: 'error',
        items: [],
        hasMore: false,
        message: status === 401 ? 'Sign in again to search' : status === 403 ? source.forbidden : source.failure,
        ...(blocked ? { retryable: false } : {}),
      };
    }
    // A newer search (or clear) owns the results now: drop this stale answer.
    if (controller !== this.controller || controller.signal.aborted) return;
    this.setGroup(source.id, result);
  }

  private setGroup(id: CommandResultGroupId, result: GroupResult): void {
    const next = new Map(this.results());
    next.set(id, result);
    this.results.set(next);
  }

  private cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.scheduledQuery = null;
    this.pending.set(false);
  }

  private async searchChats(query: string): Promise<GroupMatches> {
    const page = await this.conversations.listConversations(undefined, { q: query });
    return {
      items: page.items.map((chat) => ({
        id: `chat-${chat.id}`,
        groupId: 'chats',
        title: chat.title?.trim() || 'Untitled chat',
        ...(chat.agent?.displayName ? { subtitle: chat.agent.displayName } : {}),
        icon: 'message-circle' as AuraIconName,
        route: ['/conversation', chat.id],
      })),
      more: page.nextCursor !== null,
    };
  }

  private async searchFiles(query: string): Promise<GroupMatches> {
    const page = await this.documents.search(query);
    // Search returns passages; several can come from one file. Show each file once, best match first.
    const seen = new Set<string>();
    const items: CommandResultItem[] = [];
    for (const hit of page.items) {
      if (seen.has(hit.documentId)) continue;
      seen.add(hit.documentId);
      const excerpt = shorten(hit.excerpt);
      items.push({
        id: `file-${hit.documentId}`,
        groupId: 'files',
        title: hit.displayName,
        ...(excerpt ? { subtitle: excerpt } : {}),
        icon: 'file-text',
        route: ['/documents', hit.documentId],
      });
    }
    return { items, more: page.nextCursor !== null };
  }

  private loadArtifactsApi(): Promise<Pick<ArtifactsApi, 'list'>> {
    this.artifactsApi ??= import('@aura/aura/knowledge/artifacts').then(
      (module) => this.injector.get(module.ARTIFACTS_API, null) ?? this.injector.get(module.AuraArtifactsApi),
      (error: unknown) => {
        this.artifactsApi = null; // let Try again re-import after a failed chunk load
        throw error;
      },
    );
    return this.artifactsApi;
  }

  private async searchMade(query: string, signal: AbortSignal): Promise<GroupMatches> {
    const artifacts = await this.loadArtifactsApi();
    const page = await artifacts.list(undefined, undefined, signal);
    const needle = query.toLocaleLowerCase();
    const items: CommandResultItem[] = [];
    for (const artifact of page.items) {
      if (artifact.contentState !== 'active' || !artifact.title) continue;
      if (!artifact.title.toLocaleLowerCase().includes(needle)) continue;
      items.push({
        id: `made-${artifact.id}`,
        groupId: 'made',
        title: artifact.title,
        icon: 'sparkles',
        route: ['/artifacts', artifact.id],
      });
    }
    // Only the most recent page is matched, so "more" means more title matches in that page.
    return { items, more: false };
  }

  private async searchMemories(query: string): Promise<GroupMatches> {
    const page = await this.memories.listMemories(undefined, { q: query, scopeType: 'all' });
    return {
      items: page.items.map((memory): CommandResultItem => ({
        id: `memory-${memory.id}`,
        groupId: 'memories',
        title: shorten(memory.currentRevision.content) || 'Memory',
        icon: 'brain' as AuraIconName,
        route: ['/memory', memory.id],
        queryParams:
          memory.scope.type === 'agent'
            ? { scopeType: 'agent', agentProfileId: memory.scope.agentProfileId }
            : { scopeType: memory.scope.type },
      })),
      more: page.nextCursor !== null,
    };
  }
}

function forbidden(area: string): string {
  return `You don't have access to search your ${area}.`;
}

function loadingGroup(source: GroupSource): GroupResult {
  return { id: source.id, label: source.label, status: 'loading', items: [], hasMore: false };
}

function errorStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function shorten(text: string | null | undefined): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > SUBTITLE_MAX ? `${flat.slice(0, SUBTITLE_MAX - 1).trimEnd()}…` : flat;
}
