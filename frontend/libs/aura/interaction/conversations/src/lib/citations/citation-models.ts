/**
 * Source citations view: the shared shapes behind citation markers in chat answers and
 * research reports. Callers (chat thread, research report) build `CitationSource` lists;
 * `aura-citations-panel` renders them and loads each passage through `CitationPassageService`.
 */

/** Where a cited source lives. Only identifiers and display text; passages are loaded on demand. */
export type CitationSourceRef =
  /** A file in the Library; `locator` is the DocumentCitation locator ("section:3"). */
  | { readonly kind: 'file'; readonly documentId: string; readonly locator: string }
  /**
   * A web page read by research. `url` is already safe (public https) or null when it was
   * removed for safety. The passage needs the research id: give `researchId` when known, or
   * `taskId` (the durable task whose sourceId is the research id) for chat answers.
   */
  | { readonly kind: 'web'; readonly sourceId: string; readonly url: string | null; readonly researchId: string | null; readonly taskId: string | null }
  /** Something Aura remembered and used for the answer. */
  | { readonly kind: 'memory'; readonly memoryId: string | null; readonly candidateId: string | null }
  /** The source was deleted (for example "Research source deleted"). */
  | { readonly kind: 'gone' };

export interface CitationSource {
  /** Unique within one list: "file:<documentId>:<locator>", "web:<sourceId>", "memory:<activityId>". */
  readonly key: string;
  /** The marker number shown in the text (1-based); null for unnumbered items such as memories. */
  readonly number: number | null;
  /** Plain display title (file name, page title, "Something Aura remembers"). */
  readonly title: string;
  readonly ref: CitationSourceRef;
  /** The sentence the marker belongs to; used to pick and highlight the supporting part of a web excerpt. */
  readonly claim?: string | null;
  /** ISO time the web page was read, when known. */
  readonly retrievedAt?: string | null;
  /** Memory text already loaded by the caller (undefined: not applicable, null: still loading). */
  readonly inlinePassage?: string | null;
  /**
   * Memory sources only: why `inlinePassage` isn't there yet. 'pending': Aura is still saving the
   * memory (the panel says "Aura is still saving this memory." with no retry). 'error': the caller
   * couldn't load the memory text; the panel shows "Try again", which emits `retryInline` with this
   * source so the caller reloads it. Wins over `inlinePassage` when set.
   */
  readonly inlineState?: 'pending' | 'error' | null;
}

/** The passage behind one source, as the panel shows it. */
export type CitationPassage =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | {
      readonly status: 'ready';
      /** Muted text just before the highlighted part (may be empty). */
      readonly before: string;
      /** The highlighted supporting passage. */
      readonly passage: string;
      /** Muted text just after the highlighted part (may be empty). */
      readonly after: string;
      /** Better title found while loading (the file name), if any. */
      readonly title?: string | null;
      /** Other stored excerpts of the same web source, shown under "More from this page". */
      readonly more?: ReadonlyArray<string>;
      /** True when the server shortened what it stored. */
      readonly truncated?: boolean;
    }
  /** 404: the file, research or source was deleted. */
  | { readonly status: 'gone' }
  /** The source can't show a passage (for example a web link removed for safety and no research id). */
  | { readonly status: 'unavailable' }
  /** Anything else; the panel offers "Try again". */
  | { readonly status: 'error' };
