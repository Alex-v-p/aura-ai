import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, OnDestroy, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { MemoryActivity, Run } from '@aura/aura-api-client';
import { ApprovalStore, type ApprovalSummary } from '@aura/aura/governance/approvals';
import {
  AuraToastService,
  BadgeComponent,
  ButtonComponent,
  DialogComponent,
  IconButtonComponent,
  IconComponent,
  LoadingStateComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { focusBranchAction } from '../../branch-action-focus';
import { focusBranchEditTarget } from '../../branch-edit-focus';
import { branchNavigationAvailable } from '../../branch-navigation';
import { CitationsPanelComponent } from '../../citations/citations-panel.component';
import { ConversationAttachmentStore, type AttachmentSummary } from '../../conversation-attachments';
import { ConversationStore, type ConversationTurn } from '../../conversation-store';
import { stripCitationMarkers } from '../../safe-markdown';
import { SafeMarkdownComponent } from '../../safe-markdown.component';
import { chatCitationSources, citationKeyForMarker, citationNumbers, type MemoryPassage } from './chat-citations';
import { ChatConfirmationCardComponent, type ConfirmationOutcome } from './chat-confirmation-card.component';
import { ChatMemoryLineComponent } from './chat-memory-line.component';
import { ChatMessageEditComponent } from './chat-message-edit.component';
import { ChatRecoveredEditComponent } from './chat-recovered-edit.component';
import { ChatResearchCardComponent } from './chat-research-card.component';
import { ChatSourcesComponent } from './chat-sources.component';
import { ChatWorkStepsComponent } from './chat-work-steps.component';
import { versionLabel } from './thread-copy';

/** How close to the bottom (px) still counts as "following" the answer. */
const FOLLOW_THRESHOLD = 64;

type TurnOutcome = { readonly label: string; readonly tone: 'warning' | 'danger' | 'neutral'; readonly message: string };
interface DecidedApproval { readonly approval: ApprovalSummary; readonly outcome: ConfirmationOutcome; }

/**
 * CHAT-05..15: the current conversation's messages. Streaming, work steps, sources, research and
 * confirmation cards, memory, answer actions, editing, versions and the recovered-edit notice.
 *
 * The host is the scroll container: give it a bounded height (for example `flex: 1; min-height: 0`
 * in a column layout) so "Jump to latest" and follow-while-streaming work.
 */
@Component({
  selector: 'aura-chat-thread',
  standalone: true,
  imports: [
    RouterLink, SafeMarkdownComponent, BadgeComponent, ButtonComponent, DialogComponent, IconButtonComponent, IconComponent,
    LoadingStateComponent, PillComponent, SkeletonComponent, StatusMessageComponent, ChatConfirmationCardComponent,
    ChatMemoryLineComponent, ChatMessageEditComponent, ChatRecoveredEditComponent, ChatResearchCardComponent,
    ChatSourcesComponent, ChatWorkStepsComponent, CitationsPanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'aura-chat-thread', '(scroll)': 'onScroll()' },
  template: `
    <div class="thread" role="log" aria-label="Messages" aria-live="off">
      @if (store.loading()) {
        <div class="skeletons" aria-hidden="true">
          <aura-skeleton class="sk-user" variant="block" height="48px" width="60%" />
          <aura-skeleton variant="text" [count]="3" />
          <aura-skeleton class="sk-user" variant="block" height="40px" width="45%" />
          <aura-skeleton variant="text" [count]="2" />
        </div>
        <aura-loading-state label="Opening your chat" />
      } @else {
        <aura-chat-recovered-edit />

        @if (memoryNotice(); as notice) {
          <aura-status-message tone="warning" icon="brain" title="Couldn't load what Aura remembered.">
            <p class="notice-text">The answer itself isn't affected.</p>
            @if (lastRunId(); as runId) {
              <button auraButton variant="secondary" size="sm" type="button" (click)="store.retryMemoryActivity(runId)">Try again</button>
            }
          </aura-status-message>
        }

        @for (turn of turns(); track turn.id) {
          @if (turn.role === 'user') {
            <div class="user">
              @if (editingId() === turn.id) {
                <aura-chat-message-edit [turn]="turn" (finished)="editFinished(turn.id, $event)" />
              } @else {
                <article class="bubble" aria-label="Your message">
                  <p class="user-text">{{ turn.text }}</p>
                </article>
                @if (turn.attachments?.length) {
                  <ul class="files" aria-label="Files with this message">
                    @for (attachment of turn.attachments; track attachment.linkId || attachment.sourceId) {
                      <li>
                        @if (attachment.availability !== 'available') {
                          <span class="file is-gone" [title]="attachment.displayFilename"><aura-icon name="file-text" [size]="14" /><span class="file-name">{{ attachment.displayFilename }}</span><span class="file-note">· no longer available</span></span>
                        } @else if (attachment.kind === 'image') {
                          <button type="button" class="file" [title]="attachment.displayFilename" [attr.aria-label]="'Preview ' + attachment.displayFilename" (click)="openPreview(attachment, $event)"><aura-icon name="eye" [size]="14" /><span class="file-name">{{ attachment.displayFilename }}</span></button>
                        } @else {
                          <a class="file" [routerLink]="['/documents', attachment.sourceId]" [title]="attachment.displayFilename"><aura-icon name="file-text" [size]="14" /><span class="file-name">{{ attachment.displayFilename }}</span></a>
                        }
                      </li>
                    }
                  </ul>
                }
                <div class="acts acts-end">
                  <button auraButton variant="ghost" size="sm" icon="pencil" type="button" class="act"
                    [id]="'edit-message-' + turn.id" data-branch-edit-trigger
                    [disabled]="editDisabled()" [attr.title]="editDisabledReason()"
                    aria-label="Edit your message" (click)="beginEdit(turn.id)">Edit</button>
                </div>
              }
            </div>
          } @else {
            <div class="answer" [class.is-streaming]="turn.id === streamingTurnId()">
              <span class="brand-mark" aria-hidden="true">✦</span>
              <article class="answer-body" [attr.aria-label]="agentName(turn) + ' answer'">
                @if (turn.runId) {
                  <aura-chat-work-steps [runId]="turn.runId" [live]="turn.id === streamingTurnId()" />
                }
                @if (outcome(turn); as result) {
                  <aura-pill [tone]="result.tone">{{ result.label }}</aura-pill>
                }
                @if (turn.text) {
                  <div class="answer-text" [class.has-caret]="turn.id === streamingTurnId()">
                    <aura-safe-markdown [content]="turn.text" [citeNumbers]="citeNumbers(turn)" [activeCite]="activeCite(turn)" (cite)="openCitationMarker(turn, $event)" />
                  </div>
                }
                @if (outcome(turn); as result) {
                  <div class="outcome">
                    <p class="outcome-text">{{ result.message }}</p>
                    @if (canRunAgain()) {
                      <div class="outcome-actions">
                        @if (turnRunRetryable(turn)) {
                          <button auraButton variant="secondary" size="sm" type="button" (click)="continueTurn(turn)">Continue</button>
                        }
                        <button auraButton variant="ghost" size="sm" type="button" (click)="startOver(turn, $event)">Start over</button>
                      </div>
                    }
                  </div>
                }
                @if (turn.researchActivity) {
                  <aura-chat-research-card [activity]="turn.researchActivity" />
                }
                <aura-chat-sources [turn]="turn" [activeKey]="activeCitationKeyFor(turn)" (openSource)="openCitations(turn, $event)" />
                @if (turn.id !== streamingTurnId()) {
                  @if (answeredOnRetry(turn)) {
                    <p class="meta">Answered on the second try.</p>
                  }
                  <div class="acts" role="group" aria-label="Answer actions">
                    @if (turn.text) {
                      <button auraButton variant="ghost" size="sm" icon="copy" type="button" class="act" aria-label="Copy answer" (click)="copy(turn)">Copy</button>
                    }
                    @if (!turn.state && turn.runId && (canRunAgain() || archived())) {
                      <button auraButton variant="ghost" size="sm" icon="refresh" type="button" class="act" [disabled]="archived() || branch().loading" [attr.title]="archived() ? archivedRetryReason : null" (click)="startOver(turn, $event)">Try again</button>
                    }
                    @if (!turn.state && turn.text) {
                      <button auraButton variant="ghost" size="sm" icon="download" type="button" class="act" [busy]="saving().has(turn.id)" [disabled]="saving().has(turn.id)" (click)="saveToLibrary(turn)">
                        Save to Library <aura-badge kind="new" label="New" />
                      </button>
                    }
                    @if (turn.id === lastAssistantId() && versions().total > 1) {
                      <span class="versions" role="group" aria-label="Answer versions">
                        <button auraIconButton icon="chevron-left" size="sm" type="button" aria-label="Previous version" [disabled]="!canNavigate(-1)" (click)="navigate(-1, $event)"></button>
                        <span class="version-label" aria-live="polite">{{ branch().loading ? 'Loading…' : versions().label }}</span>
                        <button auraIconButton icon="chevron-right" size="sm" type="button" aria-label="Next version" [disabled]="!canNavigate(1)" (click)="navigate(1, $event)"></button>
                      </span>
                    }
                  </div>
                  @if (turn.id === lastAssistantId() && branchProblem(); as problem) {
                    <div class="inline-error" role="alert">
                      <p>{{ problem }}</p>
                      @if (branch().errorAction) {
                        <button auraButton variant="secondary" size="sm" type="button" (click)="retryBranch()">Try again</button>
                      }
                    </div>
                  }
                }
                <aura-chat-memory-line [turn]="turn" />
              </article>
            </div>
          }

          @if (turn.runId && turn.role === 'assistant') {
            @for (item of approvalsForRun(turn.runId); track item.approval.id) {
              <div class="card-row">
                <aura-chat-confirmation-card [approval]="item.approval" [outcome]="item.outcome" (decided)="rememberDecision($event)" />
              </div>
            }
          }
          @if (switchMarker(turn.id); as marker) {
            <p class="marker" role="note">{{ marker }}</p>
          }
        }

        @for (item of unplacedApprovals(); track item.approval.id) {
          <div class="card-row">
            <aura-chat-confirmation-card [approval]="item.approval" [outcome]="item.outcome" (decided)="rememberDecision($event)" />
          </div>
        }

        @if (thinking()) {
          <div class="answer">
            <span class="brand-mark" aria-hidden="true">✦</span>
            <div class="answer-body">
              @if (currentRunId(); as runId) { <aura-chat-work-steps [runId]="runId" [live]="true" /> }
              <p class="thinking"><span class="dots" aria-hidden="true"><span></span><span></span><span></span></span>Aura is thinking…</p>
            </div>
          </div>
        } @else if (store.runState() === 'waiting') {
          <p class="waiting"><aura-icon name="clock" [size]="16" /> Waiting for your OK on the request above…</p>
        }

        @if (runProblem(); as problem) {
          <div class="run-problem" role="alert">
            <aura-status-message [tone]="problem.kind === 'error' ? 'danger' : 'warning'" [title]="problem.title" live="off">
              <p class="notice-text">{{ problem.message }}</p>
              <div class="outcome-actions">
                @if (canRunAgain() || archived()) {
                  <button auraButton variant="primary" size="sm" type="button" [disabled]="archived()" [attr.title]="archived() ? archivedRetryReason : null" (click)="store.retry()">Try again</button>
                }
                @if (problem.kind === 'interrupted') {
                  <button auraButton variant="ghost" size="sm" type="button" (click)="dismissProblem(problem.runId)">Dismiss</button>
                }
                <button auraButton variant="ghost" size="sm" type="button" (click)="openRunDetails.emit(problem.runId)">Details</button>
              </div>
            </aura-status-message>
          </div>
        }
      }
      <span class="sr-only" aria-live="polite" aria-atomic="true">{{ announcement() }}</span>
    </div>

    @if (showJump()) {
      <div class="jump-wrap">
        <button auraButton variant="secondary" size="sm" iconEnd="chevron-down" type="button" class="jump" (click)="jumpToLatest()">
          {{ newBelow() ? 'New text below · Jump to latest' : 'Jump to latest' }}
        </button>
      </div>
    }

    <aura-citations-panel [open]="citationTurn() !== null" [sources]="citationSources()" [activeKey]="citationPanel()?.key ?? null" heading="Sources"
      (activeKeyChange)="setActiveCitation($event)" (retryInline)="retryCitationMemory()" (closed)="citationPanel.set(null)" />

    <aura-dialog [open]="preview() !== null" [title]="preview()?.displayFilename ?? 'Image'" size="lg" (closed)="closePreview()">
      <!-- Only while a preview is open: a closed dialog must not hold a "Loading the image" live status. -->
      @if (preview() !== null) {
        @if (previewUrl(); as url) {
          <img class="preview-img" [src]="url" [alt]="preview()?.displayFilename ?? ''" />
        } @else if (previewFailed()) {
          <p class="notice-text">This image can't be shown right now. Try again later.</p>
        } @else {
          <aura-loading-state label="Loading the image" />
        }
      }
    </aura-dialog>
  `,
  styles: [`
    :host { display: block; position: relative; overflow-y: auto; min-height: 0; flex: 1 1 auto; overscroll-behavior: contain; }
    .thread { display: flex; flex-direction: column; gap: var(--space-6); max-width: 760px; margin: 0 auto; padding: var(--space-6) var(--space-6) var(--space-4); box-sizing: border-box; }
    .skeletons { display: flex; flex-direction: column; gap: var(--space-4); }
    .sk-user { align-self: flex-end; }
    .user { align-self: flex-end; max-width: 80%; display: flex; flex-direction: column; align-items: flex-end; gap: var(--space-1); }
    .user:has(aura-chat-message-edit) { align-self: stretch; max-width: 100%; }
    .bubble { background: var(--surface-subtle); border-radius: var(--r-lg) var(--r-lg) 4px var(--r-lg); padding: var(--space-3) var(--space-4); color: var(--text); }
    .user-text { margin: 0; font: var(--text-body); white-space: pre-wrap; overflow-wrap: anywhere; }
    .files { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-2); }
    .file { display: inline-flex; align-items: center; gap: var(--space-1); max-width: 240px; min-height: 32px; padding: 0 var(--space-3); border: 1px solid var(--border); border-radius: 999px; background: var(--surface); color: var(--text); font: var(--text-meta); text-decoration: none; cursor: pointer; }
    a.file:hover, button.file:hover { background: var(--surface-subtle); }
    .file.is-gone { color: var(--text-muted); cursor: default; }
    .file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .file-note { white-space: nowrap; }
    .answer { display: flex; gap: var(--space-3); align-items: flex-start; }
    .brand-mark { flex: 0 0 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center; border-radius: var(--r-sm); background: var(--accent-subtle); color: var(--accent-text); font-size: 14px; }
    .answer-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--space-3); align-items: stretch; }
    .answer-body > aura-pill { align-self: flex-start; }
    .answer-text { font: var(--text-body); color: var(--text); overflow-wrap: anywhere; }
    .answer-text :is(pre) { overflow-x: auto; max-width: 100%; }
    .has-caret::after { content: ''; display: inline-block; width: 2px; height: 1em; margin-left: 2px; vertical-align: text-bottom; background: var(--accent); animation: blink 1s steps(2) infinite; }
    @keyframes blink { 50% { opacity: 0; } }
    .acts { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
    .acts-end { justify-content: flex-end; }
    .act { color: var(--text-muted); }
    .versions { display: inline-flex; align-items: center; margin-left: var(--space-2); font: var(--text-meta); color: var(--text-muted); }
    .version-label { min-width: 96px; text-align: center; }
    .meta, .notice-text, .outcome-text { margin: 0; font: var(--text-meta); color: var(--text-muted); }
    .notice-text { margin-bottom: var(--space-2); }
    .outcome { display: flex; flex-direction: column; gap: var(--space-2); }
    .outcome-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .inline-error { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); font: var(--text-meta); color: var(--danger-text); }
    .inline-error p { margin: 0; }
    .card-row { padding-left: calc(28px + var(--space-3)); }
    .marker { align-self: center; margin: 0; padding: var(--space-1) var(--space-3); border-radius: 999px; background: var(--surface-subtle); font: var(--text-meta); color: var(--text-muted); text-align: center; }
    .thinking, .waiting { margin: 0; display: inline-flex; align-items: center; gap: var(--space-2); font: var(--text-meta); color: var(--text-muted); }
    .waiting { padding-left: calc(28px + var(--space-3)); }
    .dots { display: inline-flex; gap: 3px; }
    .dots span { width: 6px; height: 6px; border-radius: 999px; background: var(--text-muted); animation: pulse 1.2s ease-in-out infinite; }
    .dots span:nth-child(2) { animation-delay: .15s; }
    .dots span:nth-child(3) { animation-delay: .3s; }
    @keyframes pulse { 0%, 80%, 100% { opacity: .3; } 40% { opacity: 1; } }
    .jump-wrap { position: sticky; bottom: var(--space-3); display: flex; justify-content: center; pointer-events: none; }
    .jump { pointer-events: auto; box-shadow: var(--shadow-md); }
    .preview-img { display: block; max-width: 100%; max-height: 70vh; margin: 0 auto; border-radius: var(--r-sm); }
    @media (prefers-reduced-motion: reduce) { .has-caret::after, .dots span { animation: none; } }
    @media (max-width: 760px) { .thread { padding: var(--space-4) var(--space-4) var(--space-3); gap: var(--space-4); } .user { max-width: 90%; } .card-row, .waiting { padding-left: 0; } }
    @media (pointer: coarse) { .file { min-height: 44px; } }
  `],
})
export class ChatThreadComponent implements OnDestroy {
  /** Emits a run id when the person asks for the details of a failed or finished answer. */
  @Output() readonly openRunDetails = new EventEmitter<string>();

  readonly store = inject(ConversationStore);
  private readonly approvalStore = inject(ApprovalStore);
  private readonly attachments = inject(ConversationAttachmentStore);
  private readonly toasts = inject(AuraToastService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly atBottom = signal(true);
  readonly newBelow = signal(false);
  readonly saving = signal<ReadonlySet<string>>(new Set());
  private readonly decided = signal<Readonly<Record<string, DecidedApproval>>>({});
  private readonly dismissedProblems = signal<ReadonlySet<string>>(new Set());
  readonly preview = signal<AttachmentSummary | null>(null);
  readonly previewUrl = signal<string | null>(null);
  readonly previewFailed = signal(false);
  private previewOpener: HTMLElement | null = null;
  /** The answer whose sources panel is open, and the source it shows. */
  readonly citationPanel = signal<{ readonly turnId: string; readonly key: string | null } | null>(null);
  /** Marker numbers per answer, kept per turn object so the Markdown input keeps its identity between checks. */
  private readonly citeNumberCache = new WeakMap<ConversationTurn, ReadonlyMap<string, number>>();
  private previewSequence = 0;
  private lastConversationId: string | null = null;

  readonly turns = computed(() => this.store.selected().turns);
  readonly branch = computed(() => this.store.selectedBranch());
  readonly editingId = computed(() => this.branch().editingMessageId);
  readonly archived = computed(() => Boolean(this.store.selected().archivedAt));
  readonly currentRunId = computed(() => this.store.selected().currentRun?.id ?? null);
  readonly lastRunId = computed(() => this.store.selected().runs.at(-1)?.id ?? null);
  readonly memoryNotice = computed(() => this.store.memoryActivityNotice());
  readonly lastAssistantId = computed(() => [...this.turns()].reverse().find((turn) => turn.role === 'assistant')?.id ?? null);
  readonly working = computed(() => this.store.runState() === 'working');

  /** The assistant turn that is still being written, if any. */
  readonly streamingTurnId = computed(() => {
    if (!this.working()) return null;
    const last = this.turns().at(-1);
    const runId = this.currentRunId();
    return last?.role === 'assistant' && (!runId || last.runId === runId) ? last.id : null;
  });
  readonly thinking = computed(() => {
    if (!this.working()) return false;
    const id = this.streamingTurnId();
    return !id || !this.turns().find((turn) => turn.id === id)?.text;
  });

  readonly canRunAgain = computed(() => !this.archived() && !this.working() && this.store.runState() !== 'waiting' && this.store.authState() === 'authenticated');
  readonly editDisabled = computed(() => this.archived() || this.working() || this.branch().loading || this.editingId() !== null);
  /** CHAT-23: on an archived chat, Try again stays visible but off, with this tooltip. */
  readonly archivedRetryReason = 'Restore the chat to get a new answer';
  readonly editDisabledReason = computed(() => this.archived() ? 'Restore the chat to edit messages' : this.working() ? 'Wait until Aura finishes answering' : null);

  readonly versions = computed(() => {
    const summaries = this.branch().summaries;
    const index = summaries.findIndex((item) => item.id === this.branch().activeId);
    const position = index >= 0 ? index : summaries.length - 1;
    return { total: summaries.length, index: position, label: versionLabel(Math.max(position, 0), summaries.length) };
  });

  readonly branchProblem = computed(() => {
    const branch = this.branch();
    if (!branch.error || branch.editingMessageId || branch.errorAction?.kind === 'edit') return null;
    const kind = branch.errorAction?.kind;
    if (kind === 'select' || kind === 'list') return `Couldn't load that version. You're still seeing ${this.versions().label.toLowerCase()}.`;
    if (kind === 'regenerate') return "Couldn't make a new answer. The current answer stays.";
    return "That didn't work. The current answer stays.";
  });

  readonly runProblem = computed(() => {
    const state = this.store.runState();
    if (state !== 'error' && state !== 'interrupted') return null;
    const conversation = this.store.selected();
    const run = conversation.currentRun ?? conversation.retryableRun ?? conversation.runs.at(-1) ?? null;
    if (!run || this.dismissedProblems().has(run.id)) return null;
    const answer = this.turns().find((turn) => turn.role === 'assistant' && turn.runId === run.id && turn.text);
    if (state === 'interrupted') {
      // An interrupted answer with text shows its own label and actions instead.
      if (answer) return null;
      return { kind: 'interrupted' as const, runId: run.id, title: 'The answer was interrupted.', message: 'What Aura wrote so far is kept.' };
    }
    return { kind: 'error' as const, runId: run.id, title: "Aura couldn't answer.", message: 'Your message is still here, so nothing is lost.' };
  });

  readonly announcement = computed(() => {
    const state = this.store.runState();
    const branch = this.store.branchAnnouncement();
    if (state === 'working') return 'Aura is answering.';
    if (state === 'waiting') return 'Aura is waiting for your OK.';
    if (state === 'error') return "Aura couldn't answer.";
    return branch;
  });

  readonly showJump = computed(() => !this.atBottom() && this.turns().length > 0);

  /** The answer the sources panel is open for; null when closed or the answer is no longer shown. */
  readonly citationTurn = computed(() => {
    const panel = this.citationPanel();
    return panel ? this.turns().find((turn) => turn.id === panel.turnId && turn.role === 'assistant') ?? null : null;
  });
  readonly citationSources = computed(() => {
    const turn = this.citationTurn();
    return turn ? chatCitationSources(turn, (activityId) => this.memoryPassage(turn, activityId)) : [];
  });
  /** The source the panel shows: the requested one, else the first numbered one (as the panel picks it). */
  readonly activeCitationKey = computed(() => {
    const sources = this.citationSources();
    const requested = this.citationPanel()?.key ?? null;
    if (requested && sources.some((source) => source.key === requested)) return requested;
    return (sources.find((source) => source.number !== null) ?? sources[0])?.key ?? null;
  });

  private readonly approvalItems = computed<ReadonlyArray<DecidedApproval | { readonly approval: ApprovalSummary; readonly outcome: null }>>(() => {
    const conversationId = this.store.selectedId();
    const pending = this.approvalStore.forConversation(conversationId);
    const pendingIds = new Set(pending.map((item) => item.id));
    const decided = Object.values(this.decided()).filter((item) => item.approval.conversationId === conversationId && !pendingIds.has(item.approval.id));
    return [...pending.map((approval) => ({ approval, outcome: this.decided()[approval.id]?.outcome ?? null })), ...decided];
  });
  private readonly placedRunIds = computed(() => new Set(this.turns().filter((turn) => turn.role === 'assistant' && turn.runId).map((turn) => turn.runId as string)));
  readonly unplacedApprovals = computed(() => this.approvalItems().filter((item) => !item.approval.runId || !this.placedRunIds().has(item.approval.runId)));

  constructor() {
    void this.approvalStore.start();
    // Follow the answer while the person is at the bottom; otherwise offer "Jump to latest".
    effect(() => {
      const conversationId = this.store.selectedId();
      const turns = this.turns();
      const tail = turns.at(-1);
      void tail?.text.length; void this.store.runState();
      untracked(() => {
        const switched = conversationId !== this.lastConversationId;
        // A new chat or version replaces the answer the sources panel belongs to.
        if (this.citationPanel() && !this.citationTurn()) this.citationPanel.set(null);
        this.lastConversationId = conversationId;
        if (switched || this.atBottom()) { this.newBelow.set(false); this.scrollToBottom(false); }
        else if (turns.length) this.newBelow.set(true);
      });
    });
  }

  ngOnDestroy(): void { this.closePreview(false); }

  onScroll(): void {
    const el = this.host.nativeElement;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_THRESHOLD;
    this.atBottom.set(atBottom);
    if (atBottom) this.newBelow.set(false);
  }

  jumpToLatest(): void { this.scrollToBottom(true); this.atBottom.set(true); this.newBelow.set(false); }

  agentName(turn: ConversationTurn): string { return this.store.agentForTurn(turn).displayName || 'Aura'; }

  private runFor(turn: ConversationTurn): Run | undefined { return turn.runId ? this.store.selected().runs.find((run) => run.id === turn.runId) : undefined; }

  outcome(turn: ConversationTurn): TurnOutcome | null {
    if (turn.role !== 'assistant' || !turn.state || turn.id === this.streamingTurnId()) return null;
    const run = this.runFor(turn);
    if (run?.status === 'canceled') return { label: 'Stopped early', tone: 'neutral', message: 'You stopped this answer. What Aura wrote so far is kept.' };
    if (turn.state === 'interrupted') return { label: 'Interrupted', tone: 'warning', message: 'The answer was interrupted. What Aura wrote so far is kept.' };
    if (turn.state === 'failed') return { label: "Couldn't finish", tone: 'danger', message: "Aura couldn't finish this answer. Nothing else was changed." };
    return { label: 'Partial answer', tone: 'warning', message: "Aura couldn't finish everything, so part of the answer may be missing." };
  }

  turnRunRetryable(turn: ConversationTurn): boolean {
    const status = this.runFor(turn)?.status;
    return status === 'canceled' || status === 'failed' || status === 'interrupted';
  }

  answeredOnRetry(turn: ConversationTurn): boolean { return !turn.state && Boolean(this.runFor(turn)?.retryOfRunId); }

  continueTurn(turn: ConversationTurn): void { if (turn.runId) this.store.retryRunById(this.store.selectedId(), turn.runId); }

  async startOver(turn: ConversationTurn, event: Event): Promise<void> {
    const trigger = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null;
    if (await this.store.regenerateAssistant(turn.id)) queueMicrotask(() => focusBranchAction(trigger));
  }

  dismissProblem(runId: string): void { this.dismissedProblems.update((set) => new Set([...set, runId])); }

  /** Marker number per source id for this answer's text; the same map object while the turn is unchanged. */
  citeNumbers(turn: ConversationTurn): ReadonlyMap<string, number> | null {
    if (!turn.webCitations?.length) return null;
    let numbers = this.citeNumberCache.get(turn);
    if (!numbers) { numbers = citationNumbers(turn); this.citeNumberCache.set(turn, numbers); }
    return numbers;
  }

  /** Opens the sources panel for an answer, at one source (or at the top with `key` null). */
  openCitations(turn: ConversationTurn, key: string | null): void {
    this.citationPanel.set({ turnId: turn.id, key });
    const recalled = (turn.memoryActivities ?? []).filter((activity) => activity.action === 'recalled');
    if (recalled.some((activity) => !this.store.memoryPopupRecord(activity.id) && !this.store.memoryPopupIsLoading(activity.id))) {
      void this.store.loadMemoryPopup(turn.id);
    }
  }

  /** A "[source:<id>]" marker in the answer text was clicked. */
  openCitationMarker(turn: ConversationTurn, sourceId: string): void {
    const key = citationKeyForMarker(turn, sourceId);
    if (key) this.openCitations(turn, key);
  }

  /** The key of the source the panel shows for this answer, or null when it isn't open for it. */
  activeCitationKeyFor(turn: ConversationTurn): string | null {
    return this.citationTurn()?.id === turn.id ? this.activeCitationKey() : null;
  }

  /** The (lowercased) web source id whose marker should look "on" in this answer's text. */
  activeCite(turn: ConversationTurn): string | null {
    const key = this.activeCitationKeyFor(turn);
    return key?.startsWith('web:') ? key.slice(4).toLowerCase() : null;
  }

  /** The panel's "Try again" for a memory that couldn't load. */
  retryCitationMemory(): void {
    const turn = this.citationTurn();
    if (turn) void this.store.loadMemoryPopup(turn.id);
  }

  setActiveCitation(key: string): void {
    this.citationPanel.update((panel) => panel ? { ...panel, key } : panel);
  }

  /** What Aura remembered, from the records the memory line loads; no text while loading, still saving or failed. */
  private memoryPassage(turn: ConversationTurn, activityId: string): MemoryPassage {
    const record = this.store.memoryPopupRecord(activityId);
    if (record?.kind === 'memory') return { text: record.detail.currentRevision.content };
    if (record?.kind === 'candidate' && record.detail.content) return { text: record.detail.content };
    const activity: MemoryActivity | undefined = turn.memoryActivities?.find((item) => item.id === activityId);
    if (activity?.reconciliationStatus === 'pending') return { text: null, state: 'pending' };
    if (this.store.memoryPopupError(activityId) && !this.store.memoryPopupIsLoading(activityId)) return { text: null, state: 'error' };
    return { text: null };
  }

  async copy(turn: ConversationTurn): Promise<void> {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      // Copy the words only: inline source markers mean nothing outside Aura.
      await navigator.clipboard.writeText(stripCitationMarkers(turn.text));
      this.toasts.show({ message: 'Copied', tone: 'success' });
    } catch {
      this.toasts.show({ message: "Couldn't copy. Select the text and copy it yourself.", tone: 'danger' });
    }
  }

  async saveToLibrary(turn: ConversationTurn): Promise<void> {
    if (this.saving().has(turn.id)) return;
    this.saving.update((set) => new Set([...set, turn.id]));
    try {
      const saved = await this.store.saveAnswerToLibrary(turn.id);
      this.toasts.show({ message: 'Saved to Made by Aura', tone: 'success', actionLabel: 'Open', action: () => void this.router.navigate(['/artifacts', saved.artifactId]) });
    } catch (error: unknown) {
      const status = (error as { readonly status?: number | null } | null)?.status;
      const message = status === 409 ? "This answer is still being written. Save it when it's done." : "Couldn't save to Library. Nothing was changed.";
      this.toasts.show({ message, tone: 'danger' });
    } finally {
      this.saving.update((set) => { const next = new Set(set); next.delete(turn.id); return next; });
    }
  }

  beginEdit(messageId: string): void { this.store.beginEditMessage(messageId); }

  editFinished(messageId: string, result: 'saved' | 'cancelled'): void {
    // The edited message can be replaced by the new version; fall back to the first Edit button.
    setTimeout(() => focusBranchEditTarget({ triggerId: `edit-message-${messageId}`, fallback: 'first-edit-or-toolbar' }));
    if (result === 'saved') this.jumpToLatest();
  }

  canNavigate(direction: -1 | 1): boolean {
    const branch = this.branch();
    return !branch.loading && branch.summaries.length > 1 && branchNavigationAvailable(branch.summaries, branch.activeId, direction);
  }

  async navigate(direction: -1 | 1, event: Event): Promise<void> {
    const trigger = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null;
    if (await this.store.navigateBranch(direction)) queueMicrotask(() => focusBranchAction(trigger));
  }

  async retryBranch(): Promise<void> { await this.store.retryBranchAction(); }

  approvalsForRun(runId: string): ReadonlyArray<{ readonly approval: ApprovalSummary; readonly outcome: ConfirmationOutcome | null }> {
    return this.approvalItems().filter((item) => item.approval.runId === runId);
  }

  rememberDecision(event: { readonly approval: ApprovalSummary; readonly outcome: ConfirmationOutcome }): void {
    if (event.outcome === 'failed') return;
    this.decided.update((items) => ({ ...items, [event.approval.id]: event }));
  }

  /** "Switched to Researcher · Calm and thorough" after the message where the setup changed. */
  switchMarker(messageId: string): string | null {
    const conversation = this.store.selected();
    const agent = conversation.assignments.find((item) => item.afterMessageId === messageId && item.reason !== 'initial')?.agent;
    const persona = conversation.personaAssignments.find((item) => item.afterMessageId === messageId && item.reason !== 'initial')?.persona;
    if (!agent && !persona) return null;
    return `Switched to ${[agent?.displayName, persona?.displayName].filter(Boolean).join(' · ')}`;
  }

  openPreview(attachment: AttachmentSummary, event: Event): void {
    this.previewOpener = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.closePreview(false);
    this.preview.set(attachment);
    const request = ++this.previewSequence;
    void this.attachments.preview(attachment.sourceId).then((url) => {
      if (request !== this.previewSequence) { if (url) this.attachments.revokePreview(url); return; }
      if (url) this.previewUrl.set(url); else this.previewFailed.set(true);
    }).catch(() => { if (request === this.previewSequence) this.previewFailed.set(true); });
  }

  closePreview(returnFocus = true): void {
    this.previewSequence += 1;
    const url = this.previewUrl();
    if (url) this.attachments.revokePreview(url);
    this.previewUrl.set(null);
    this.previewFailed.set(false);
    const wasOpen = this.preview() !== null;
    this.preview.set(null);
    if (returnFocus && wasOpen) { const opener = this.previewOpener; queueMicrotask(() => opener?.focus()); }
  }

  private scrollToBottom(smooth: boolean): void {
    const el = this.host.nativeElement;
    const run = (): void => {
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reduced ? 'smooth' : 'auto' });
      else el.scrollTop = el.scrollHeight;
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run);
  }
}
