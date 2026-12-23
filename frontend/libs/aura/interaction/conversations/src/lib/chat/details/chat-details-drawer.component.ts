import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, booleanAttribute, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MemoryActivity } from '@aura/aura-api-client';
import {
  AuraPreferencesService, ButtonComponent, DrawerComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, NoPermissionComponent, TruncateComponent,
} from '@aura/shared/ui';
import type { AttachmentSummary } from '../../conversation-attachments';
import { ConversationStore, visibleMemoryActivities } from '../../conversation-store';
import { formatWhen, lastAnswerSummary, sortRunsNewestFirst } from './run-details-format';
import { RunDetailsDialogComponent } from './run-details-dialog.component';

/** Files beyond this collapse behind "Show all N files". */
export const VISIBLE_FILE_ROWS = 5;

interface MemoryRow { readonly key: string; readonly activityId: string; readonly text: string | null; readonly loading: boolean }

/**
 * CHAT-20 chat details drawer: who answers, how they talk, the files and memories this chat used,
 * and an Advanced section with the model and "See how this answer was made" (CHAT-21).
 * Ids and revisions show only when Settings > Advanced > "Show technical details" is on.
 *
 * The design's "Open in Observatory" link is deliberately left out: ADR_REQUIRED. ADR-0017 and
 * docs/architecture/module-boundaries.md forbid any Observatory link or label in Aura Web; it
 * needs an ADR amendment or Alex's explicit decision first.
 */
@Component({
  selector: 'aura-chat-details-drawer',
  standalone: true,
  imports: [
    RouterLink, DrawerComponent, ButtonComponent, IconComponent, LoadingStateComponent, ErrorStateComponent, NoPermissionComponent, TruncateComponent,
    RunDetailsDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-drawer [open]="open" title="Chat details" headingId="chat-details-heading" (closed)="closed.emit()">
      @switch (state()) {
        @case ('loading') {
          <aura-loading-state label="Loading details" skeleton="text" [count]="4" />
        }
        @case ('error') {
          <aura-error-state title="Couldn't load the chat details." message="The chat itself still works." [headingLevel]="3" compact (retry)="reload()" />
        }
        @case ('no-access') {
          <aura-no-permission action="see this chat's details" [headingLevel]="3" compact />
        }
        @default {
          <dl class="summary">
            <div>
              <dt>Assistant</dt>
              <dd>
                @if (assistantLink(); as link) {
                  <a [routerLink]="link" class="link">{{ assistantName() }}</a>
                } @else {
                  {{ assistantName() }}
                }
              </dd>
            </div>
            <div><dt>Personality</dt><dd>{{ personalityName() }}</dd></div>
            @if (startedAt()) { <div><dt>Started</dt><dd>{{ startedAt() }}</dd></div> }
          </dl>

          <section class="group" aria-labelledby="chat-details-files">
            <h3 id="chat-details-files">Files in this chat@if (files().length > visibleFileLimit) { <span class="count"> · {{ files().length }}</span> }</h3>
            @if (files().length === 0) {
              <p class="muted">None yet. Use Add files under the message box.</p>
            } @else {
              <ul class="rows">
                @for (file of visibleFiles(); track file.kind + file.sourceId) {
                  <li>
                    <aura-icon [name]="file.kind === 'image' ? 'eye' : 'file-text'" [size]="16" />
                    @if (file.kind === 'document' && file.availability === 'available') {
                      <a class="row-link" [routerLink]="['/documents', file.sourceId]"><aura-truncate [text]="file.displayFilename" /></a>
                    } @else {
                      <span class="row-text"><aura-truncate [text]="file.displayFilename" /></span>
                      @if (file.availability === 'unavailable') { <span class="muted small">No longer available</span> }
                    }
                  </li>
                }
              </ul>
              @if (hiddenFileCount() > 0) {
                <button auraButton type="button" variant="ghost" size="sm" icon="chevron-down" (click)="showAllFiles.set(true)">Show all {{ files().length }} files</button>
              }
            }
          </section>

          <section class="group" aria-labelledby="chat-details-memory">
            <h3 id="chat-details-memory">What Aura remembered</h3>
            @if (memories().length === 0) {
              <p class="muted">Nothing from memory was used in this chat.</p>
            } @else {
              <ul class="rows">
                @for (memory of memories(); track memory.key) {
                  <li>
                    <aura-icon name="brain" [size]="16" />
                    <span class="row-text">
                      @if (memory.text) { <aura-truncate [text]="memory.text" [lines]="2" /> }
                      @else if (memory.loading) { <span class="muted">Loading…</span> }
                      @else { <span class="muted">A saved memory</span> }
                    </span>
                  </li>
                }
              </ul>
            }
            <a routerLink="/memory" class="link small">Manage memory</a>
          </section>

          <details class="advanced">
            <summary>Advanced</summary>
            <dl class="summary">
              @if (modelName(); as model) { <div><dt>Model</dt><dd class="wrap">{{ model }}</dd></div> }
              @if (lastAnswer(); as last) { <div><dt>Last answer</dt><dd>{{ last }}</dd></div> }
              @if (answerVersions() > 1) { <div><dt>Answer versions</dt><dd>{{ answerVersions() }}</dd></div> }
              @if (showTechnical()) {
                <div><dt>Chat</dt><dd class="mono">{{ conversation().id }}</dd></div>
                @if (latestRun(); as run) {
                  <div><dt>Latest run</dt><dd class="mono">{{ run.id }}</dd></div>
                  <div><dt>Agent revision</dt><dd class="mono">{{ run.agentRevisionId }}</dd></div>
                }
              }
            </dl>
            @if (latestRun()) {
              <button auraButton type="button" variant="secondary" size="sm" icon="list-checks" (click)="openRunDetails()">See how this answer was made</button>
            } @else {
              <p class="muted small">Details about how answers were made show here after Aura answers.</p>
            }
            <!-- "Open in Observatory" from the design is intentionally absent: ADR_REQUIRED (ADR-0017). -->
          </details>
        }
      }
    </aura-drawer>
    <aura-run-details-dialog [open]="runDialogOpen()" [runId]="runDialogRunId()" (closed)="closeRunDetails()" />
  `,
  styles: [`
    :host { display: contents; }
    .summary { display: grid; gap: var(--space-3); margin: 0; }
    .summary > div { display: grid; gap: var(--space-1); }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); font-size: 0.8125rem; }
    .group { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-2); padding-top: var(--space-4); }
    h3 { font: var(--text-label); margin: 0; }
    .count { color: var(--text-muted); font-weight: 400; }
    .muted { color: var(--text-muted); margin: 0; }
    .small { font: var(--text-meta); }
    .rows { display: flex; flex-direction: column; gap: var(--space-1); list-style: none; margin: 0; padding: 0; }
    .rows li { align-items: center; display: flex; gap: var(--space-2); min-height: 32px; min-width: 0; }
    .rows aura-icon { color: var(--text-muted); flex: 0 0 auto; }
    .row-link, .row-text { flex: 1 1 auto; min-width: 0; }
    .row-link, .link { border-radius: var(--r-sm); color: var(--accent-text); text-decoration: underline; text-underline-offset: 2px; }
    .row-link { align-items: center; display: flex; min-height: 32px; }
    .link { align-self: flex-start; display: inline-flex; align-items: center; min-height: 24px; }
    .row-link:hover, .link:hover { color: var(--accent-hover); }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-4); }
    .advanced summary { border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 24px; padding: var(--space-1) 0; }
    .advanced[open] { display: flex; flex-direction: column; gap: var(--space-3); }
    .advanced button { align-self: flex-start; }
    @media (pointer: coarse) { .rows li, .row-link { min-height: 44px; } .link, .advanced summary { min-height: 44px; } }
  `],
})
export class ChatDetailsDrawerComponent implements OnChanges {
  private readonly store = inject(ConversationStore);
  private readonly preferences = inject(AuraPreferencesService);

  @Input({ transform: booleanAttribute }) open = false;
  @Output() readonly closed = new EventEmitter<void>();

  readonly visibleFileLimit = VISIBLE_FILE_ROWS;
  readonly showAllFiles = signal(false);
  readonly runDialogOpen = signal(false);
  readonly runDialogRunId = signal<string | null>(null);
  /** Where focus goes after "See how this answer was made" closes: whatever opened the drawer. */
  private returnFocusTo: HTMLElement | null = null;

  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());
  readonly conversation = computed(() => this.store.selected());
  readonly state = computed<'loading' | 'error' | 'no-access' | 'ready'>(() => {
    const auth = this.store.authState();
    if (auth === 'error') return 'error';
    if (auth === 'unauthenticated' || auth === 'forbidden') return 'no-access';
    if (auth === 'loading' || (this.store.loading() && this.conversation().turns.length === 0)) return 'loading';
    return 'ready';
  });

  readonly assistantName = computed(() => this.conversation().agent?.displayName || 'Aura');
  readonly assistantLink = computed<ReadonlyArray<string> | null>(() => {
    const profileId = this.conversation().agent?.profileId;
    return profileId ? ['/agents', profileId] : null;
  });
  readonly personalityName = computed(() => this.conversation().persona?.displayName || "The assistant's default");
  readonly startedAt = computed(() => {
    const conversation = this.conversation();
    const times = [...conversation.runs.map((run) => run.createdAt), ...conversation.assignments.map((item) => item.changedAt)]
      .map((value) => Date.parse(value)).filter((value) => Number.isFinite(value));
    return times.length ? formatWhen(new Date(Math.min(...times)).toISOString()) : '';
  });

  readonly files = computed<ReadonlyArray<AttachmentSummary>>(() => {
    const seen = new Set<string>();
    const files: AttachmentSummary[] = [];
    for (const turn of this.conversation().turns) {
      for (const file of turn.attachments ?? []) {
        const key = `${file.kind}:${file.sourceId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        files.push(file);
      }
    }
    return files;
  });
  readonly visibleFiles = computed(() => (this.showAllFiles() ? this.files() : this.files().slice(0, VISIBLE_FILE_ROWS)));
  readonly hiddenFileCount = computed(() => this.files().length - this.visibleFiles().length);

  private readonly recalled = computed<ReadonlyArray<{ readonly turnId: string; readonly activity: MemoryActivity }>>(() => {
    const seen = new Set<string>();
    const items: { turnId: string; activity: MemoryActivity }[] = [];
    for (const turn of this.conversation().turns) {
      for (const activity of visibleMemoryActivities(turn.memoryActivities ?? [])) {
        if (activity.action !== 'recalled') continue;
        const key = activity.memoryId ?? activity.candidateId ?? activity.id;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ turnId: turn.id, activity });
      }
    }
    return items;
  });
  readonly memories = computed<ReadonlyArray<MemoryRow>>(() => this.recalled().map(({ activity }) => {
    const record = this.store.memoryPopupRecord(activity.id);
    const text = record?.kind === 'memory' ? record.detail.currentRevision?.content?.trim() || null : null;
    return { key: activity.memoryId ?? activity.candidateId ?? activity.id, activityId: activity.id, text, loading: this.store.memoryPopupIsLoading(activity.id) };
  }));

  readonly latestRun = computed(() => sortRunsNewestFirst(this.conversation().runs)[0] ?? null);
  readonly modelName = computed(() => {
    const modelId = this.latestRun()?.modelId || this.conversation().modelId;
    if (!modelId) return null;
    const model = this.store.models().find((item) => item.id === modelId);
    return `${model?.displayName || modelId} (from the assistant)`;
  });
  readonly lastAnswer = computed(() => {
    const run = this.latestRun();
    return run ? lastAnswerSummary(run) : null;
  });
  readonly answerVersions = computed(() => this.store.selectedBranch().summaries.length);

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['open']) return;
    if (this.open) {
      this.returnFocusTo = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.loadMemoryText();
    } else {
      this.showAllFiles.set(false);
    }
  }

  reload(): void { void this.store.load(); }

  /** Opens CHAT-21 and closes the drawer, so there is never a dialog on top of a drawer. */
  openRunDetails(): void {
    this.runDialogRunId.set(this.latestRun()?.id ?? null);
    this.runDialogOpen.set(true);
    this.closed.emit();
  }

  closeRunDetails(): void {
    this.runDialogOpen.set(false);
    const target = this.returnFocusTo;
    if (target?.isConnected) queueMicrotask(() => target.focus());
  }

  /** Fetch the text of the memories this chat used, once per turn. */
  private loadMemoryText(): void {
    const turnIds = new Set<string>();
    for (const { turnId, activity } of this.recalled()) {
      if (!this.store.memoryPopupRecord(activity.id) && !this.store.memoryPopupIsLoading(activity.id)) turnIds.add(turnId);
    }
    for (const turnId of turnIds) void this.store.loadMemoryPopup(turnId);
  }
}
