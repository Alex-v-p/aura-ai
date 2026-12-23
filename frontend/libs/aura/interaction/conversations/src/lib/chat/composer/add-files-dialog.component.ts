import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnDestroy, Output, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import {
  AuraInputDirective, ButtonComponent, DialogComponent, DrawerComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent,
  IconButtonComponent, IconComponent, LoadingStateComponent, NoPermissionComponent, StatusMessageComponent, TabsComponent, type AuraTab,
} from '@aura/shared/ui';
import { ATTACHMENT_MAX_PER_MESSAGE, ConversationAttachmentStore, IMAGE_ATTACHMENT_ACCEPT, type AttachmentSelection, type ImageAttachment } from '../../conversation-attachments';
import { ConversationStore } from '../../conversation-store';
import {
  ADD_FILES_LIMITS_COPY, DOCUMENT_ACCEPT_TYPES, LIMIT_COPY, addFilesLabel, composerFileKind, documentUploadRow, fileTypeLabel, formatBytes, imageUploadRow,
  rejectedUploadRow, uploadSummary, type UploadRow,
} from './composer-copy';
import { ImagePreviewDialogComponent, type PreviewableImage } from './image-preview-dialog.component';
import { isPhoneViewport } from './phone-viewport';

export type AddFilesTab = 'upload' | 'files' | 'images';

const TABS: ReadonlyArray<AuraTab> = [{ id: 'upload', label: 'Upload' }, { id: 'files', label: 'Files' }, { id: 'images', label: 'Images' }];
const THUMBNAILS = 24;

/**
 * Add files (CHAT-17, CHAT-18): Upload · Files · Images. Picks go straight into the message's selection
 * (the attachment store); Cancel puts the selection back the way it was when the dialog opened.
 * A dialog on wide screens, a full-width sheet on phones. Deleting a saved image asks inline.
 */
@Component({
  selector: 'aura-chat-add-files',
  standalone: true,
  imports: [
    DatePipe, NgTemplateOutlet, AuraInputDirective, ButtonComponent, DialogComponent, DrawerComponent, EmptyStateComponent, ErrorStateComponent, FieldComponent,
    IconButtonComponent, IconComponent, ImagePreviewDialogComponent, LoadingStateComponent, NoPermissionComponent, StatusMessageComponent, TabsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (phone()) {
      <aura-drawer [open]="isOpen()" title="Add files" description="Aura reads them to answer this message." headingId="add-files-heading" (closed)="cancel()">
        <ng-container *ngTemplateOutlet="body" />
        <div drawerFooter><ng-container *ngTemplateOutlet="footer" /></div>
      </aura-drawer>
    } @else {
      <aura-dialog [open]="isOpen()" size="lg" title="Add files" description="Aura reads them to answer this message." (closed)="cancel()">
        <ng-container *ngTemplateOutlet="body" />
        <div dialogActions><ng-container *ngTemplateOutlet="footer" /></div>
      </aura-dialog>
    }

    <ng-template #body>
      <div class="body">
        <aura-tabs [tabs]="tabs" label="Where the files come from" panelId="add-files" [activeId]="tab()" (activeChange)="setTab($event)" />
        @if (limitReached()) {
          <aura-status-message tone="warning">{{ limitCopy }} Remove one to add another.</aura-status-message>
        }
        <div class="panel" [id]="'add-files-' + tab()" role="tabpanel" [attr.aria-labelledby]="'add-files-tab-' + tab()">
          @switch (tab()) {
            @case ('upload') {
              <div class="drop" [class.over]="dragOver()" (dragover)="onDragOver($event)" (dragleave)="dragOver.set(false)" (drop)="onDrop($event)">
                <aura-icon name="upload" [size]="20" />
                <p class="drop-text">Drop files here, or <button auraButton type="button" size="sm" variant="secondary" (click)="fileInput.click()">Choose files</button></p>
                <p class="meta">{{ limitsCopy }}</p>
                <input #fileInput class="sr-only" type="file" multiple tabindex="-1" aria-hidden="true" [accept]="accept" (change)="onPicked($event)" />
              </div>
              @if (uploadRows().length) {
                <ul class="rows" aria-label="Files you added">
                  @for (row of uploadRows(); track row.key) {
                    <li class="upload-row" [class.failed]="row.phase === 'failed'" [attr.role]="row.phase === 'failed' ? 'alert' : null">
                      <aura-icon [name]="row.phase === 'ready' ? 'circle-check' : row.phase === 'failed' ? 'circle-alert' : 'file-text'" [size]="18" class="row-icon" />
                      <span class="row-main">
                        <span class="name" [attr.title]="row.filename">{{ row.filename }}</span>
                        <span class="meta" [attr.role]="row.phase === 'failed' ? null : 'status'">{{ row.text }}</span>
                        @if (row.progress !== null) { <progress max="100" [value]="row.progress" [attr.aria-label]="'Upload progress for ' + row.filename"></progress> }
                      </span>
                      @if (row.canRetry) { <button auraButton type="button" size="sm" variant="ghost" (click)="retry(row)">Try again</button> }
                      @if (row.phase !== 'ready') { <button auraButton type="button" size="sm" variant="ghost" (click)="removeRow(row)">Remove</button> }
                    </li>
                  }
                </ul>
              }
            }
            @case ('files') {
              @if (documents.authRequired()) {
                <ng-container *ngTemplateOutlet="signedOut; context: { what: 'files' }" />
              } @else if (documents.permissionDenied()) {
                <aura-no-permission compact [headingLevel]="3" action="open your files from here" message="Ask the owner of this Aura to give you access. Your message is kept." />
              } @else if (documents.loading() && !documents.documents().items.length) {
                <aura-loading-state label="Loading your files" skeleton="row" [count]="4" />
              } @else if (documents.error() && !documents.documents().items.length) {
                <aura-error-state compact [headingLevel]="3" title="Your files couldn't load." message="Try again in a moment. Uploading still works." (retry)="documents.load()" />
              } @else if (!readyDocuments().length) {
                <aura-empty-state icon="file-text" [headingLevel]="3" title="No ready files yet" message="Upload a file, or wait until Aura finishes reading the ones you added.">
                  <button auraButton type="button" variant="primary" icon="upload" (click)="setTab('upload')">Upload a file</button>
                </aura-empty-state>
              } @else {
                <aura-field label="Search your files" for="add-files-search" hideLabel>
                  <input auraInput id="add-files-search" type="search" placeholder="Search your files" [value]="query()" (input)="onSearch($event)" />
                </aura-field>
                <ul class="rows list" aria-label="Ready files">
                  @for (document of visibleDocuments(); track document.id) {
                    <li>
                      <button type="button" class="pick-row" [class.selected]="isSelected({ kind: 'document', documentId: document.id })" [attr.aria-pressed]="isSelected({ kind: 'document', documentId: document.id })" (click)="toggle({ kind: 'document', documentId: document.id })">
                        <aura-icon name="file-text" [size]="18" class="row-icon" />
                        <span class="row-main">
                          <span class="name" [attr.title]="document.filename">{{ document.filename }}</span>
                          <span class="meta">{{ typeLabel(document.mediaType, document.filename) }} · {{ size(document.byteCount) }} · added {{ document.createdAt | date: 'd MMM' }}</span>
                        </span>
                        @if (isSelected({ kind: 'document', documentId: document.id })) { <aura-icon name="check" [size]="18" class="check" /> }
                      </button>
                    </li>
                  } @empty {
                    <li class="meta">No files match "{{ query() }}".</li>
                  }
                </ul>
                @if (query().trim()) { <p class="meta">{{ visibleDocuments().length }} of {{ readyDocuments().length }} files</p> }
                <p class="meta">Only files Aura has finished reading are listed. Files still being read show up here when they're ready.</p>
              }
            }
            @case ('images') {
              @if (deleteNotice(); as notice) { <aura-status-message tone="success">{{ notice }}</aura-status-message> }
              @if (attachments.errorKind() === 'auth') {
                <ng-container *ngTemplateOutlet="signedOut; context: { what: 'images' }" />
              } @else if (attachments.errorKind() === 'permission') {
                <aura-no-permission compact [headingLevel]="3" action="open your images from here" message="Ask the owner of this Aura to give you access. Your message is kept." />
              } @else if (attachments.loading() && !attachments.images().length) {
                <aura-loading-state label="Loading your images" skeleton="row" [count]="4" />
              } @else if (attachments.error() && !attachments.images().length) {
                <aura-error-state compact [headingLevel]="3" title="Your saved images couldn't load." message="Try again in a moment. Uploading still works." (retry)="attachments.load()" />
              } @else if (!attachments.images().length) {
                <aura-empty-state icon="file-text" [headingLevel]="3" title="No saved images yet" message="Images you add to a chat are saved here so you can use them again.">
                  <button auraButton type="button" variant="primary" icon="upload" (click)="setTab('upload')">Upload an image</button>
                </aura-empty-state>
              } @else {
                <ul class="rows list" aria-label="Saved images">
                  @for (image of attachments.images(); track image.attachmentId) {
                    <li class="image-row" [class.selected]="isSelected({ kind: 'image', attachmentId: image.attachmentId })">
                      <div class="image-main">
                        <button type="button" class="thumb" [disabled]="image.availability !== 'available'" [attr.aria-label]="'Preview ' + image.displayFilename" (click)="preview(image)">
                          @if (thumbnail(image.attachmentId); as src) { <img [src]="src" alt="" /> } @else { <aura-icon name="eye" [size]="18" /> }
                        </button>
                        <span class="row-main">
                          <span class="name" [attr.title]="image.displayFilename">{{ image.displayFilename }}</span>
                          <span class="meta">{{ image.availability === 'available' ? typeLabel(image.mediaType, image.displayFilename) + ' · ' + size(image.byteCount) : 'Being removed' }}</span>
                        </span>
                        @if (image.availability === 'available') {
                          <button auraButton type="button" size="sm" [variant]="isSelected({ kind: 'image', attachmentId: image.attachmentId }) ? 'primary' : 'secondary'" [attr.aria-pressed]="isSelected({ kind: 'image', attachmentId: image.attachmentId })" [attr.aria-label]="(isSelected({ kind: 'image', attachmentId: image.attachmentId }) ? 'Selected: ' : 'Select ') + image.displayFilename" (click)="toggle({ kind: 'image', attachmentId: image.attachmentId })">{{ isSelected({ kind: 'image', attachmentId: image.attachmentId }) ? 'Selected' : 'Select' }}</button>
                          <button auraIconButton type="button" size="sm" icon="trash" [attr.aria-label]="'Delete ' + image.displayFilename" title="Delete" [disabled]="deletingId() === image.attachmentId" (click)="askDelete(image)"></button>
                        } @else {
                          <button auraButton type="button" size="sm" variant="ghost" [busy]="deletingId() === image.attachmentId" (click)="deleteImage(image)">Retry deletion</button>
                        }
                      </div>
                      @if (confirmDeleteId() === image.attachmentId) {
                        <div class="confirm" role="group" [attr.aria-label]="'Delete ' + image.displayFilename + '?'">
                          <p class="confirm-title">Delete {{ image.displayFilename }}?</p>
                          <p class="meta">It's removed from your saved images. Chats that used it will show "Image removed".</p>
                          @if (deleteError()) { <p class="error" role="alert">Couldn't delete the image. It's still in your library.</p> }
                          <div class="confirm-actions">
                            <button auraButton type="button" size="sm" variant="secondary" [disabled]="deletingId() === image.attachmentId" (click)="cancelDelete()">Cancel</button>
                            <button auraButton type="button" size="sm" variant="danger" [busy]="deletingId() === image.attachmentId" [disabled]="deletingId() === image.attachmentId" (click)="deleteImage(image)">{{ deletingId() === image.attachmentId ? 'Deleting…' : deleteError() ? 'Retry deletion' : 'Delete' }}</button>
                          </div>
                        </div>
                      }
                    </li>
                  }
                </ul>
              }
            }
          }
        </div>
      </div>
    </ng-template>

    <ng-template #footer>
      <p class="footer-note" aria-live="polite">{{ footerNote() }}</p>
      <button auraButton type="button" variant="secondary" (click)="cancel()">Cancel</button>
      <button auraButton type="button" variant="primary" (click)="done()">{{ doneLabel() }}</button>
    </ng-template>

    <ng-template #signedOut let-what="what">
      <div class="signed-out" role="alert">
        <p class="confirm-title">Your session ended</p>
        <p class="meta">Sign in again to see your {{ what }}. Nothing was changed.</p>
        <button auraButton type="button" variant="primary" (click)="store.login()">Sign in again</button>
        <p class="meta">You'll come back to this page after signing in.</p>
      </div>
    </ng-template>

    <aura-chat-image-preview [image]="previewImage()" (closed)="previewImage.set(null)" />
  `,
  styles: [`
    :host { display: contents; }
    .body { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .panel { display: flex; flex-direction: column; gap: var(--space-3); min-height: 200px; min-width: 0; }
    .drop { align-items: center; background: var(--surface-subtle); border: 1.5px dashed var(--control-border); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; }
    .drop.over { background: var(--accent-subtle); border-color: var(--accent); }
    .drop-text { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: center; margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .rows { display: flex; flex-direction: column; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .list { max-height: min(48dvh, 420px); overflow-y: auto; }
    .upload-row, .pick-row, .image-main { align-items: center; display: flex; gap: var(--space-3); min-width: 0; }
    .upload-row { border: 1px solid var(--border); border-radius: var(--r-md); padding: var(--space-2) var(--space-3); }
    .upload-row.failed { background: var(--danger-surface); border-color: var(--danger); }
    .upload-row.failed .meta { color: var(--danger-text); }
    .row-icon { color: var(--text-muted); flex: 0 0 auto; }
    .row-main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .name { font: var(--text-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    progress { accent-color: var(--accent); height: 6px; width: 100%; }
    .pick-row { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); color: var(--text); cursor: pointer; font: inherit; min-height: 52px; padding: var(--space-2) var(--space-3); text-align: left; width: 100%; }
    .pick-row:hover { background: var(--surface-subtle); }
    .pick-row:focus-visible, .thumb:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .pick-row.selected, .image-row.selected { background: var(--accent-subtle); border-color: var(--accent); }
    .check { color: var(--accent-text); flex: 0 0 auto; }
    .image-row { border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-2) var(--space-3); }
    .thumb { align-items: center; background: var(--surface-sunken); border: 0; border-radius: var(--r-sm); color: var(--text-muted); cursor: zoom-in; display: inline-flex; flex: 0 0 auto; height: 44px; justify-content: center; overflow: hidden; padding: 0; width: 44px; }
    .thumb:disabled { cursor: default; }
    .thumb img { height: 100%; object-fit: cover; width: 100%; }
    .confirm { background: var(--surface); border: 1px solid var(--danger); border-radius: var(--r-sm); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); }
    .confirm-title { font: var(--text-label); margin: 0; overflow-wrap: anywhere; }
    .confirm-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: flex-end; }
    .error { color: var(--danger-text); font: var(--text-meta); margin: 0; }
    .signed-out { align-items: flex-start; display: flex; flex-direction: column; gap: var(--space-2); }
    .footer-note { color: var(--text-muted); flex: 1 1 auto; font: var(--text-meta); margin: 0 auto 0 0; align-self: center; }
    @media (max-width: 760px) { .list { max-height: none; } }
  `],
})
export class AddFilesDialogComponent implements OnDestroy {
  readonly store = inject(ConversationStore);
  readonly attachments = inject(ConversationAttachmentStore);
  readonly documents = inject(DocumentsStore);
  @ViewChild('fileInput') private fileInput?: ElementRef<HTMLInputElement>;

  @Input() set open(value: boolean) { this.isOpen.set(value); }
  @Input() set initialTab(value: AddFilesTab) { this.startTab.set(value); }
  /** Emitted on Cancel, Done/Add, Escape or the scrim. The selection is already in the attachment store. */
  @Output() readonly closed = new EventEmitter<void>();

  readonly isOpen = signal(false);
  readonly startTab = signal<AddFilesTab>('upload');

  readonly tabs = TABS;
  readonly accept = `${IMAGE_ATTACHMENT_ACCEPT},${DOCUMENT_ACCEPT_TYPES}`;
  readonly limitsCopy = ADD_FILES_LIMITS_COPY;
  readonly limitCopy = LIMIT_COPY;
  readonly phone = isPhoneViewport();

  readonly tab = signal<AddFilesTab>('upload');
  readonly query = signal('');
  readonly dragOver = signal(false);
  readonly rejected = signal<ReadonlyArray<{ readonly key: string; readonly filename: string }>>([]);
  readonly previewImage = signal<PreviewableImage | null>(null);
  readonly thumbnails = signal<Readonly<Record<string, string>>>({});
  readonly confirmDeleteId = signal<string | null>(null);
  readonly deletingId = signal<string | null>(null);
  readonly deleteError = signal(false);
  readonly deleteNotice = signal<string | null>(null);

  readonly uploadRows = computed<ReadonlyArray<UploadRow>>(() => [
    ...this.documents.uploads().map(documentUploadRow),
    ...this.attachments.uploads().map(imageUploadRow),
    ...this.rejected().map((item) => rejectedUploadRow(item.key, item.filename)),
  ]);
  readonly readyDocuments = computed(() => this.documents.documents().items.filter((document) => document.status === 'ready'));
  readonly visibleDocuments = computed(() => {
    const query = this.query().trim().toLowerCase();
    return query ? this.readyDocuments().filter((document) => document.filename.toLowerCase().includes(query)) : this.readyDocuments();
  });
  readonly selectedImages = computed(() => this.attachments.selected().filter((item) => item.kind === 'image').length);
  readonly selectedFiles = computed(() => this.attachments.selected().length - this.selectedImages());
  readonly limitReached = computed(() => this.attachments.limitNotice() !== null);
  readonly doneLabel = computed(() => addFilesLabel(this.selectedFiles(), this.selectedImages()));
  readonly footerNote = computed(() => {
    if (this.tab() === 'upload') return uploadSummary(this.uploadRows());
    const count = this.attachments.selected().length;
    return count ? `${count} selected · up to ${ATTACHMENT_MAX_PER_MESSAGE} per message` : `Up to ${ATTACHMENT_MAX_PER_MESSAGE} per message`;
  });

  private snapshot: ReadonlyArray<AttachmentSelection> = [];
  private thumbnailEpoch = 0;

  constructor() {
    effect(() => {
      if (!this.isOpen()) return;
      untracked(() => {
        this.snapshot = this.attachments.selected();
        this.tab.set(this.startTab());
        this.query.set('');
        this.deleteNotice.set(null);
        this.confirmDeleteId.set(null);
      });
    });
    effect(() => {
      if (!this.isOpen() || this.tab() !== 'images') return;
      const images = this.attachments.images().filter((image) => image.availability === 'available').slice(0, THUMBNAILS);
      untracked(() => images.forEach((image) => void this.loadThumbnail(image.attachmentId)));
    });
    effect(() => { if (!this.isOpen()) untracked(() => this.clearThumbnails()); });
  }

  setTab(tab: string): void { if (tab === 'upload' || tab === 'files' || tab === 'images') this.tab.set(tab); }
  onSearch(event: Event): void { this.query.set((event.target as HTMLInputElement).value); }
  isSelected(item: AttachmentSelection): boolean { return this.attachments.isSelected(item); }
  toggle(item: AttachmentSelection): void { this.attachments.toggle(item); }
  typeLabel(mediaType: string, filename: string): string { return fileTypeLabel(mediaType, filename); }
  size(bytes: number): string { return formatBytes(bytes); }
  thumbnail(id: string): string | null { return this.thumbnails()[id] ?? null; }

  onDragOver(event: DragEvent): void { event.preventDefault(); this.dragOver.set(true); }
  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    void this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }
  onPicked(event: Event): void {
    const element = event.target as HTMLInputElement;
    const files = Array.from(element.files ?? []);
    element.value = '';
    void this.addFiles(files);
  }

  /** Sends PDF/Word to Library › Files and images to the image store; both get selected for this message. */
  async addFiles(files: ReadonlyArray<File>): Promise<void> {
    for (const file of files) {
      const kind = composerFileKind(file);
      if (kind === 'unsupported') {
        this.rejected.update((items) => [...items, { key: `rejected-${Date.now()}-${items.length}-${file.name}`, filename: file.name }]);
      } else if (kind === 'document') {
        const accepted = await this.documents.upload(file);
        const upload = this.documents.uploads().find((item) => item.filename === file.name && item.documentId);
        if (accepted && upload?.documentId && !this.isSelected({ kind: 'document', documentId: upload.documentId })) this.toggle({ kind: 'document', documentId: upload.documentId });
      } else {
        await this.attachments.upload(file);
      }
    }
  }

  retry(row: UploadRow): void {
    if (row.source === 'document') this.documents.retryUpload(row.key);
    else if (row.source === 'image') this.attachments.retryUpload(row.key);
  }

  async removeRow(row: UploadRow): Promise<void> {
    if (row.source === 'rejected') { this.rejected.update((items) => items.filter((item) => item.key !== row.key)); return; }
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

  preview(image: ImageAttachment): void {
    if (image.availability !== 'available') return;
    this.previewImage.set({ ...image, sourceId: image.attachmentId });
  }

  askDelete(image: ImageAttachment): void {
    this.deleteError.set(false);
    this.deleteNotice.set(null);
    this.confirmDeleteId.set(image.attachmentId);
  }
  cancelDelete(): void { this.confirmDeleteId.set(null); this.deleteError.set(false); }

  async deleteImage(image: ImageAttachment): Promise<void> {
    if (this.deletingId()) return;
    this.deletingId.set(image.attachmentId);
    this.deleteError.set(false);
    const result = await this.attachments.deleteImage(image);
    this.deletingId.set(null);
    if (result === 'failed') {
      this.deleteError.set(true);
      this.confirmDeleteId.set(image.attachmentId);
      return;
    }
    const thumb = this.thumbnails()[image.attachmentId];
    if (thumb) this.attachments.revokePreview(thumb);
    this.thumbnails.update((items) => { const next = { ...items }; delete next[image.attachmentId]; return next; });
    this.attachments.remove({ kind: 'image', attachmentId: image.attachmentId });
    this.confirmDeleteId.set(null);
    this.deleteNotice.set(`${image.displayFilename} was deleted.`);
  }

  /** Puts the selection back to how it was when the dialog opened. */
  cancel(): void {
    this.attachments.setSelected(this.snapshot);
    this.closed.emit();
  }

  done(): void { this.closed.emit(); }

  /** Opens the system file picker (the composer's paperclip can call this straight away). */
  chooseFiles(): void { this.fileInput?.nativeElement.click(); }

  ngOnDestroy(): void { this.clearThumbnails(); }

  private async loadThumbnail(id: string): Promise<void> {
    if (this.thumbnails()[id]) return;
    const epoch = this.thumbnailEpoch;
    const url = await this.attachments.preview(id).catch(() => null);
    if (url && epoch === this.thumbnailEpoch && this.isOpen()) this.thumbnails.update((items) => ({ ...items, [id]: url }));
    else if (url) this.attachments.revokePreview(url);
  }

  private clearThumbnails(): void {
    this.thumbnailEpoch += 1;
    Object.values(this.thumbnails()).forEach((url) => this.attachments.revokePreview(url));
    if (Object.keys(this.thumbnails()).length) this.thumbnails.set({});
  }
}
