import { A11yModule } from '@angular/cdk/a11y';
import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Input, OnDestroy, ViewChild, booleanAttribute, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AgentStore, isBuiltInAuraAgent } from '@aura/aura/interaction/agents';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import { AuraToastService, ButtonComponent, DrawerComponent, IconButtonComponent, IconComponent, StatusMessageComponent } from '@aura/shared/ui';
import { Image as ImageIcon } from 'lucide';
import { selectedDocumentIsPending } from '../../conversation-attachment-readiness';
import { ConversationAttachmentStore, type AttachmentSelection } from '../../conversation-attachments';
import { ConversationStore } from '../../conversation-store';
import { AddFilesDialogComponent, type AddFilesTab } from './add-files-dialog.component';
import { ChangeSetupDialogComponent } from './change-setup-dialog.component';
import { ChatOptionsPanelComponent, type ChatOptionsResult } from './chat-options-panel.component';
import { documentUploadRow, imageUploadRow, visionHint, type UploadRow } from './composer-copy';
import { ImagePreviewDialogComponent, type PreviewableImage } from './image-preview-dialog.component';
import { isPhoneViewport } from './phone-viewport';

let nextComposerId = 0;
const MAX_LINES_HEIGHT = 8 * 24 + 8;

/**
 * The chat composer (CHAT-16): message box, the files picked for this message, upload progress, the vision
 * hint, Add files (CHAT-17), the Chat options chip (CHAT-03, with the CHAT-04 confirm) and Send / Stop.
 * Enter sends, Shift+Enter adds a line. Reads and writes the ConversationStore directly; the draft text and
 * the picked files belong to the current chat, so switching chats keeps each draft.
 */
@Component({
  selector: 'aura-chat-composer',
  standalone: true,
  imports: [
    A11yModule, RouterLink, AddFilesDialogComponent, ButtonComponent, ChangeSetupDialogComponent, ChatOptionsPanelComponent, DrawerComponent,
    IconButtonComponent, IconComponent, ImagePreviewDialogComponent, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      @if (modelUnavailable()) {
        <aura-status-message tone="danger" class="banner">
          <strong>{{ assistantName() }}'s default model isn't available.</strong>
          Choose another model in Chat options, or check Settings › Advanced. Your message is kept.
          <span class="banner-actions">
            <button auraButton type="button" size="sm" variant="secondary" [disabled]="controlsDisabled()" (click)="openOptions(true)">Choose another model</button>
            <a auraButton size="sm" variant="ghost" routerLink="/settings/advanced">Settings › Advanced</a>
          </span>
        </aura-status-message>
      } @else if (store.defaultDraftAgentResolution() === 'failed' && isDraft()) {
        <aura-status-message tone="danger" class="banner">
          Assistants couldn't load. Try again to start chatting.
          <span class="banner-actions"><button auraButton type="button" size="sm" icon="refresh" (click)="retryAssistants()">Try again</button></span>
        </aura-status-message>
      } @else if (visibleNotice(); as notice) {
        <aura-status-message tone="danger" class="banner" [id]="noticeId">{{ notice }}</aura-status-message>
      }

      <form class="composer composer-wrap" [class.disabled]="boxDisabled()" (submit)="submit($event)"
        [attr.data-conversation-ready]="ready() ? 'true' : 'false'" [attr.aria-busy]="ready() ? 'false' : 'true'">
        <label class="sr-only" [for]="boxId">Message Aura</label>
        <textarea #box [id]="boxId" class="box" rows="2" [value]="store.draft()" [placeholder]="boxPlaceholder()" [disabled]="boxDisabled()"
          [attr.aria-describedby]="describedBy()" (input)="onInput($event)" (keydown)="onKeydown($event)"></textarea>
        <span class="sr-only" [id]="keysId">Press Enter to send. Press Shift and Enter for a new line.</span>

        @if (chips().length) {
          <ul class="chips" aria-label="Files for this message">
            @for (chip of chips(); track chip.key) {
              <li class="chip">
                @if (chip.kind === 'image') {
                  <aura-icon [icon]="imageIcon" [size]="16" />
                  @if (chip.preview) {
                    <button type="button" class="chip-name link" [attr.title]="chip.name" [attr.aria-label]="'Preview ' + chip.name" (click)="previewImage.set(chip.preview)">{{ chip.name }}</button>
                  } @else { <span class="chip-name" [attr.title]="chip.name">{{ chip.name }}</span> }
                } @else {
                  <aura-icon name="file-text" [size]="16" />
                  <span class="chip-name" [attr.title]="chip.name">{{ chip.name }}</span>
                }
                @if (chip.pending) { <span class="chip-state">Reading…</span> }
                <button auraIconButton type="button" size="sm" icon="x" class="chip-remove" [attr.aria-label]="'Remove ' + chip.name" [disabled]="branchEditing()" (click)="remove(chip.item)"></button>
              </li>
            }
          </ul>
        }

        @if (uploadRows().length) {
          <ul class="uploads" aria-label="Files on the way">
            @for (row of uploadRows(); track row.key) {
              <li class="upload" [class.failed]="row.phase === 'failed'">
                <span class="upload-name" [attr.title]="row.filename">{{ row.filename }}</span>
                <span class="upload-text" [attr.role]="row.phase === 'failed' ? 'alert' : 'status'">{{ row.text }}</span>
                @if (row.progress !== null) { <progress max="100" [value]="row.progress" [attr.aria-label]="'Upload progress for ' + row.filename"></progress> }
                @if (row.phase === 'failed') {
                  @if (row.canRetry) { <button auraButton type="button" size="sm" variant="ghost" (click)="retryUpload(row)">Try again</button> }
                  <button auraButton type="button" size="sm" variant="ghost" (click)="removeUpload(row)">Remove</button>
                }
              </li>
            }
          </ul>
        }

        @if (visionProblem()) {
          <p class="vision" role="alert" [id]="visionId" [attr.title]="visionModelsTooltip()">
            <aura-icon name="triangle-alert" [size]="16" />
            <span>{{ visionText() }}</span>
            <button auraButton type="button" size="sm" variant="ghost" [disabled]="controlsDisabled()" (click)="openOptions(true)">Chat options</button>
          </p>
        }

        <div class="tools">
          <button auraButton type="button" size="sm" variant="secondary" icon="paperclip" class="tool" [disabled]="boxDisabled()" aria-haspopup="dialog" [attr.aria-expanded]="addFilesOpen()" (click)="openAddFiles()">Add files</button>
          @if (optionsVisible()) {
            <button #optionsButton auraButton type="button" size="sm" variant="secondary" icon="bot" iconEnd="chevron-down" class="tool options-chip"
              aria-haspopup="dialog" [attr.aria-expanded]="optionsOpen()" [attr.aria-label]="'Chat options: ' + assistantName() + (modelUnavailable() ? ', needs attention' : '')"
              [disabled]="controlsDisabled()" (click)="toggleOptions()">
              <span class="chip-label">{{ assistantName() }}</span>
              @if (modelUnavailable()) { <span class="attention" aria-hidden="true">!</span> }
            </button>
          }
          <span class="spacer"></span>
          @if (!ready() && store.authState() === 'authenticated' && !archived()) {
            <span class="waiting" role="status">Getting your assistants ready…</span>
          }
          @if (working()) {
            <button auraButton type="button" size="sm" variant="secondary" icon="stop" aria-label="Stop the answer" (click)="store.stop()">Stop</button>
          } @else {
            <button auraButton type="submit" size="sm" variant="primary" icon="send" aria-label="Send message" [disabled]="!canSubmit()">Send</button>
          }
        </div>

        @if (optionsOpen() && !phone()) {
          <div class="scrim" aria-hidden="true" (click)="closeOptions()"></div>
          <div class="popover" role="dialog" aria-modal="true" [attr.aria-labelledby]="optionsHeadingId" cdkTrapFocus cdkTrapFocusAutoCapture (keydown.escape)="closeOptions(); $event.stopPropagation()">
            <aura-chat-options-panel [headingId]="optionsHeadingId" [startAdvanced]="optionsAdvanced()" (closed)="closeOptions()" (applied)="onApplied($event)" />
          </div>
        }
      </form>
      @if (blockedReason(); as reason) { <p class="disclaimer blocked" role="status">{{ reason }}</p> } @else { <p class="disclaimer">Aura can make mistakes. Check important numbers.</p> }
    </div>

    @if (phone()) {
      <aura-drawer [open]="optionsOpen()" title="Chat options" headingId="chat-options-sheet-heading" (closed)="closeOptions()">
        @if (optionsOpen()) {
          <aura-chat-options-panel [showHeading]="false" [startAdvanced]="optionsAdvanced()" (closed)="closeOptions()" (applied)="onApplied($event)" />
        }
      </aura-drawer>
    }

    <aura-chat-add-files [open]="addFilesOpen()" [initialTab]="addFilesTab()" (closed)="closeAddFiles()" />
    <aura-chat-change-setup-dialog />
    <aura-chat-image-preview [image]="previewImage()" (closed)="previewImage.set(null)" />
  `,
  styles: [`
    :host { display: block; }
    .wrap { box-sizing: border-box; display: flex; flex-direction: column; gap: var(--space-2); margin: 0 auto; max-width: 808px; width: 100%; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
    .composer { background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-lg); box-shadow: var(--shadow-sm); display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-3) var(--space-3) 10px var(--space-4); position: relative; }
    .composer:focus-within { border-color: var(--accent); }
    .composer.disabled { background: var(--surface-subtle); }
    .box { background: transparent; border: 0; box-sizing: border-box; color: var(--text); font: var(--text-body); line-height: 24px; max-height: ${MAX_LINES_HEIGHT}px; min-height: 48px; outline: none; overflow-y: auto; padding: 0; resize: none; width: 100%; }
    .box::placeholder { color: var(--text-muted); }
    .box:disabled { cursor: not-allowed; }
    .chips, .uploads { display: flex; flex-wrap: wrap; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .uploads { flex-direction: column; }
    .chip { align-items: center; background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 999px; display: inline-flex; gap: 6px; max-width: min(260px, 100%); min-height: 32px; padding: 0 2px 0 10px; }
    .chip-name { background: none; border: 0; color: var(--text); font: var(--text-meta); min-width: 0; overflow: hidden; padding: 0; text-overflow: ellipsis; white-space: nowrap; }
    .chip-name.link { cursor: zoom-in; min-height: 24px; text-decoration: underline; text-decoration-color: var(--border); text-underline-offset: 3px; }
    .chip-name.link:focus-visible { border-radius: 4px; outline: 2px solid var(--focus); outline-offset: 2px; }
    .chip-state { color: var(--text-muted); font: var(--text-meta); white-space: nowrap; }
    .upload { align-items: center; border: 1px solid var(--border); border-radius: var(--r-sm); display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3); }
    .upload.failed { background: var(--danger-surface); border-color: var(--danger); }
    .upload-name { font: var(--text-label); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .upload-text { color: var(--text-muted); flex: 1 1 160px; font: var(--text-meta); }
    .upload.failed .upload-text { color: var(--danger-text); }
    .upload progress { accent-color: var(--accent); flex: 1 1 100%; height: 6px; }
    .vision { align-items: center; background: var(--warning-surface); border-radius: var(--r-sm); color: var(--warning-text); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-2); margin: 0; padding: var(--space-2) var(--space-3); }
    .vision span { flex: 1 1 200px; }
    .tools { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .tool { border-radius: 999px; }
    .options-chip { max-width: 220px; }
    .chip-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .attention { align-items: center; background: var(--danger); border-radius: 999px; color: var(--on-danger); display: inline-flex; font-size: 11px; font-weight: 700; height: 16px; justify-content: center; width: 16px; }
    .spacer { flex: 1 1 auto; }
    .waiting { color: var(--text-muted); font: var(--text-meta); }
    .disclaimer { color: var(--text-muted); font: var(--text-meta); margin: 0; text-align: center; }
    .disclaimer.blocked { color: var(--text); }
    .scrim { background: var(--scrim); inset: 0; position: fixed; z-index: 30; }
    .popover { background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-lg); bottom: calc(100% + var(--space-2)); box-shadow: var(--shadow-md); box-sizing: border-box; left: 0; max-height: min(70dvh, 640px); overflow-y: auto; padding: var(--space-4); position: absolute; width: min(400px, calc(100vw - 32px)); z-index: 31; }
    @media (max-width: 760px) {
      .composer { padding: 10px 10px 8px 12px; }
      .options-chip { max-width: 160px; }
      .waiting { flex-basis: 100%; order: 5; }
    }
    @media (forced-colors: active) { .composer, .popover { border-color: CanvasText; } }
  `],
})
export class ChatComposerComponent implements AfterViewInit, OnDestroy {
  readonly store = inject(ConversationStore);
  readonly attachments = inject(ConversationAttachmentStore);
  readonly documents = inject(DocumentsStore);
  private readonly agentStore = inject(AgentStore);
  private readonly toast = inject(AuraToastService);
  @ViewChild('box') private boxRef?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('optionsButton', { read: ElementRef }) private optionsButtonRef?: ElementRef<HTMLButtonElement>;

  /** Placeholder for the message box. */
  @Input() set placeholder(value: string) { this.placeholderText.set(value || 'Message Aura…'); }
  /** Focus the message box when the composer appears. */
  @Input({ transform: booleanAttribute }) autofocus = false;
  /** Show the Chat options chip (assistant, personality, model). */
  @Input({ transform: booleanAttribute }) set showOptions(value: boolean) { this.optionsVisible.set(value); }
  /** Why sending is off right now (offline, assistant turned off). Shown under the box; Send stays off while set. */
  @Input() set sendBlockedReason(value: string | null | undefined) { this.blockedReason.set(value?.trim() || null); }
  readonly blockedReason = signal<string | null>(null);

  readonly placeholderText = signal('Message Aura…');
  readonly optionsVisible = signal(true);

  readonly imageIcon = ImageIcon;
  readonly phone = isPhoneViewport();
  private readonly uid = nextComposerId++;
  readonly boxId = `chat-composer-${this.uid}`;
  readonly keysId = `chat-composer-keys-${this.uid}`;
  readonly noticeId = `chat-composer-notice-${this.uid}`;
  readonly visionId = `chat-composer-vision-${this.uid}`;
  readonly optionsHeadingId = `chat-options-heading-${this.uid}`;

  readonly optionsOpen = signal(false);
  readonly optionsAdvanced = signal(false);
  readonly addFilesOpen = signal(false);
  readonly addFilesTab = signal<AddFilesTab>('upload');
  readonly previewImage = signal<PreviewableImage | null>(null);

  readonly isDraft = computed(() => this.store.selected().id.startsWith('draft-'));
  readonly archived = computed(() => Boolean(this.store.selected().archivedAt));
  readonly working = computed(() => this.store.runState() === 'working');
  readonly branchEditing = computed(() => this.store.selectedBranch().editingMessageId !== null);
  readonly assistantName = computed(() => this.store.selectedAgent().displayName || 'Aura');
  readonly boxDisabled = computed(() => this.archived() || this.branchEditing() || this.store.authState() !== 'authenticated');
  readonly controlsDisabled = computed(() => ['working', 'waiting'].includes(this.store.runState()) || this.store.authState() !== 'authenticated' || this.archived() || this.store.selectedBranch().loading || this.branchEditing());
  readonly boxPlaceholder = computed(() => {
    if (this.store.authState() !== 'authenticated') return 'Sign in to chat with Aura.';
    if (this.archived()) return 'This chat is archived. Restore it to reply.';
    if (this.branchEditing()) return 'Finish editing your message first.';
    return this.placeholderText();
  });

  readonly modelUnavailable = computed(() => this.store.authState() === 'authenticated' && this.store.models().length > 0 && !this.store.models().some((model) => model.id === this.store.selectedModelId() && model.selectable));
  readonly defaultAgentReady = computed(() => !this.isDraft() || Boolean(this.store.selected().agent) || this.store.defaultDraftAgentResolution() === 'resolved');
  /**
   * True once sign-in, the model list and the default assistant have all settled. Mirrored on the form as
   * `data-conversation-ready` (and `aria-busy`) so end-to-end tests wait for it before typing: filling the box
   * earlier can be overwritten by the first ready-state update.
   */
  readonly ready = computed(() => this.store.authState() === 'authenticated' && !this.store.loading() && this.store.models().some((model) => model.selectable) && !this.agentStore.loading() && this.defaultAgentReady());
  readonly visibleNotice = computed(() => {
    const notice = this.store.notice();
    if (!notice || this.modelUnavailable()) return null;
    // A failed or interrupted answer is shown in the thread next to the reply (CHAT-07).
    if (['error', 'interrupted'].includes(this.store.runState())) return null;
    return notice;
  });

  readonly selectedImageCount = computed(() => this.attachments.selected().filter((item) => item.kind === 'image').length);
  readonly modelSupportsVision = computed(() => {
    const model = this.store.models().find((item) => item.id === this.store.selectedModelId());
    return Boolean(model?.selectable && model.capabilities.includes('vision'));
  });
  readonly visionProblem = computed(() => this.selectedImageCount() > 0 && (!this.modelSupportsVision() || this.store.modelVisionRequiredFor()));
  readonly visionText = computed(() => visionHint(this.assistantName()));
  readonly visionModelsTooltip = computed(() => {
    const rejected = this.store.modelVisionRequiredFor() ? this.store.selectedModelId() : null;
    const names = this.store.models().filter((model) => model.selectable && model.capabilities.includes('vision') && model.id !== rejected).map((model) => model.displayName);
    return names.length ? `Models that can look at images: ${names.join(', ')}` : null;
  });

  readonly uploadRows = computed<ReadonlyArray<UploadRow>>(() => [
    ...this.documents.uploads().map(documentUploadRow),
    ...this.attachments.uploads().map(imageUploadRow),
  ].filter((row) => row.phase !== 'ready'));

  readonly chips = computed(() => this.attachments.selected().map((item) => {
    if (item.kind === 'image') {
      const image = this.attachments.images().find((candidate) => candidate.attachmentId === item.attachmentId);
      return {
        key: `image:${item.attachmentId}`, kind: 'image' as const, item, name: image?.displayFilename ?? 'Image', pending: false,
        preview: image && image.availability === 'available' ? { ...image, sourceId: image.attachmentId } as PreviewableImage : null,
      };
    }
    const document = this.documents.documents().items.find((candidate) => candidate.id === item.documentId);
    const upload = this.documents.uploads().find((candidate) => candidate.documentId === item.documentId);
    return { key: `document:${item.documentId}`, kind: 'document' as const, item, name: document?.filename ?? upload?.filename ?? 'File', pending: this.documentPending(item.documentId), preview: null };
  }));

  readonly uploading = computed(() =>
    this.documents.uploads().some((item) => ['validating', 'creating', 'uploading'].includes(item.state))
    || this.attachments.uploads().some((item) => item.state === 'uploading' || item.state === 'processing' || item.state === 'validating')
    || this.attachments.selected().some((item) => item.kind === 'document' && this.documentPending(item.documentId)));
  readonly canSubmit = computed(() => !this.blockedReason() && this.store.canSend() && this.defaultAgentReady() && !this.uploading() && !this.visionProblem() && !this.branchEditing());
  readonly describedBy = computed(() => [this.keysId, this.visibleNotice() ? this.noticeId : '', this.visionProblem() ? this.visionId : ''].filter(Boolean).join(' '));

  private libraryLoaded = false;
  private acceptanceRevision = 0;
  private hydratedId: string | null = null;
  private wasEditing = false;
  private principal: string | null = null;

  constructor() {
    // Load the file and image libraries once the owner is signed in.
    effect(() => {
      if (this.store.authState() !== 'authenticated' || this.libraryLoaded) return;
      this.libraryLoaded = true;
      untracked(() => { void this.attachments.load(); void this.documents.load(); });
    });
    // After Core accepted a message, its files are no longer this chat's draft.
    effect(() => {
      const revision = this.store.attachmentAcceptanceRevision();
      const acceptedId = this.store.attachmentAcceptanceConversationId();
      if (revision <= this.acceptanceRevision) return;
      this.acceptanceRevision = revision;
      untracked(() => {
        if (acceptedId !== this.store.selectedId()) return;
        this.attachments.clear();
        this.store.setDraftAttachmentsFor(acceptedId, []);
      });
    });
    // Each chat keeps its own picked files: load them into the picker when the chat changes or an edit ends.
    effect(() => {
      const id = this.store.selectedId();
      const editing = this.branchEditing();
      const endedEdit = this.wasEditing && !editing;
      this.wasEditing = editing;
      if (editing || (id === this.hydratedId && !endedEdit)) return;
      this.hydratedId = id;
      untracked(() => this.attachments.setSelected(this.store.attachmentsFor(id)));
    });
    // …and write picks back to the chat's draft (not while the thread edits a message, which owns the picker then).
    effect(() => {
      const selected = this.attachments.selected();
      if (this.branchEditing() || this.store.selectedId() !== this.hydratedId) return;
      untracked(() => this.store.setDraftAttachments(selected));
    });
    // A sign-out or account switch drops the owner's cached images.
    effect(() => {
      const session = this.store.session();
      const principal = session ? `${session.principal.issuer}\u0000${session.principal.subject}` : null;
      const changed = this.principal !== null && principal !== this.principal;
      const ended = this.store.authState() !== 'authenticated' && (this.principal !== null || this.libraryLoaded);
      this.principal = principal;
      if (!changed && !ended) return;
      untracked(() => { this.previewImage.set(null); this.attachments.reset(); this.libraryLoaded = false; this.hydratedId = null; });
    });
    // A new chat starts with Aura (the built-in assistant) until the user picks another.
    effect(() => {
      const conversation = this.store.selected();
      if (!conversation.id.startsWith('draft-') || conversation.agent) return;
      const authenticated = this.store.authState() === 'authenticated';
      const aura = this.agentStore.activeAgents().find(isBuiltInAuraAgent);
      const current = aura?.revisions.find((revision) => revision.revisionId === aura.currentRevisionId);
      const loading = this.agentStore.loading();
      untracked(() => {
        this.store.requireDefaultDraftAgent();
        if (authenticated && current) this.store.setDefaultDraftAgent(current);
        else if (authenticated && !loading) this.store.failDefaultDraftAgent(this.agentStore.notice() ?? "Assistants couldn't load. Try again to start chatting.");
      });
    });
    effect(() => { if (this.store.agentRefreshRequested() > 0) untracked(() => void this.agentStore.load()); });
    // Options can't change while Aura answers, when signed out or on an archived chat.
    effect(() => { if (this.controlsDisabled() && untracked(() => this.optionsOpen())) untracked(() => this.optionsOpen.set(false)); });
    // Grow the box with its text, up to 8 lines.
    effect(() => { this.store.draft(); queueMicrotask(() => this.resize()); });
  }

  ngAfterViewInit(): void {
    if (this.autofocus) queueMicrotask(() => this.focus());
  }

  ngOnDestroy(): void {
    this.previewImage.set(null);
  }

  /** Puts the cursor at the end of the message box. */
  focus(): void {
    const box = this.boxRef?.nativeElement;
    if (!box || box.disabled) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  onInput(event: Event): void {
    this.store.updateDraft((event.target as HTMLTextAreaElement).value);
    this.resize();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    this.submit();
  }

  submit(event?: Event): void {
    event?.preventDefault();
    const box = this.boxRef?.nativeElement;
    if (box && box.value !== this.store.draft()) this.store.updateDraft(box.value);
    if (!this.canSubmit()) return;
    this.store.setDraftAttachments(this.attachments.selected());
    if (this.store.send()) queueMicrotask(() => this.focus());
  }

  remove(item: AttachmentSelection): void { this.attachments.remove(item); }

  retryUpload(row: UploadRow): void {
    if (row.source === 'document') this.documents.retryUpload(row.key);
    else if (row.source === 'image') this.attachments.retryUpload(row.key);
  }

  async removeUpload(row: UploadRow): Promise<void> {
    if (row.source === 'image') { this.attachments.removeUpload(row.key); return; }
    const upload = this.documents.uploads().find((item) => item.key === row.key);
    if (upload?.documentId) {
      const document = this.documents.documents().items.find((item) => item.id === upload.documentId);
      const removed = await this.documents.remove(upload.documentId, document?.version ?? upload.documentVersion ?? 1);
      if (!removed) return;
      this.attachments.remove({ kind: 'document', documentId: upload.documentId });
    }
    this.documents.removeUpload(row.key);
  }

  retryAssistants(): void { this.store.requireDefaultDraftAgent(); void this.agentStore.load(); }

  openAddFiles(tab: AddFilesTab = 'upload'): void {
    if (this.boxDisabled()) return;
    this.addFilesTab.set(tab);
    this.addFilesOpen.set(true);
  }

  closeAddFiles(): void {
    this.addFilesOpen.set(false);
    queueMicrotask(() => this.focus());
  }

  toggleOptions(): void {
    if (this.optionsOpen()) this.closeOptions();
    else this.openOptions();
  }

  /** Opens Chat options; `advanced` opens straight onto the model choice. */
  openOptions(advanced = false): void {
    if (this.controlsDisabled()) return;
    this.optionsAdvanced.set(advanced);
    this.optionsOpen.set(true);
  }

  closeOptions(): void {
    if (!this.optionsOpen()) return;
    this.optionsOpen.set(false);
    queueMicrotask(() => this.optionsButtonRef?.nativeElement.focus());
  }

  onApplied(result: ChatOptionsResult): void {
    this.closeOptions();
    if (!result.needsConfirm && !this.isDraft()) this.toast.show({ message: 'Chat options saved. They apply to your next message.', tone: 'success' });
  }

  private documentPending(documentId: string): boolean {
    const upload = this.documents.uploads().find((item) => item.documentId === documentId);
    if (upload?.state === 'ready' || upload?.state === 'duplicate') return false;
    if (upload) return true;
    return selectedDocumentIsPending(documentId, this.documents.documents().items);
  }

  private resize(): void {
    const box = this.boxRef?.nativeElement;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, MAX_LINES_HEIGHT)}px`;
  }
}
