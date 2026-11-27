import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnDestroy, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import { ButtonComponent, DialogComponent, ErrorStateComponent, LoadingStateComponent } from '@aura/shared/ui';
import { ConversationAttachmentStore } from '../../conversation-attachments';
import { fileTypeLabel, formatBytes } from './composer-copy';

/** What the preview needs to know about an image (an `AttachmentSummary` or a library `ImageAttachment` both fit). */
export interface PreviewableImage {
  /** The attachment id the preview endpoint takes (`AttachmentSummary.sourceId`, `ImageAttachment.attachmentId`). */
  readonly sourceId: string;
  readonly displayFilename: string;
  readonly mediaType: string;
  readonly byteCount: number;
  readonly availability: 'available' | 'unavailable';
  readonly width?: number | null;
  readonly height?: number | null;
}

/** Images taller or wider than this are drawn scaled to fit, with a note and "Open full size". */
const LARGE_SIDE = 2048;

/**
 * Image preview (CHAT-19). The parent sets `image` to open it and clears it on `(closed)`.
 * Loads the authorized preview through the attachment store, revokes the object URL on close,
 * and covers loading, failed (Try again), removed image and large image states.
 */
@Component({
  selector: 'aura-chat-image-preview',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, ErrorStateComponent, LoadingStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="!!current()" size="lg" [title]="current()?.displayFilename || 'Image preview'" [description]="meta()" (closed)="close()">
      <div class="preview-body">
        @if (!current()) {
        } @else if (current()?.availability === 'unavailable') {
          <p class="removed" role="status">This image was removed from your library.</p>
        } @else if (url(); as src) {
          <img class="preview-image" [src]="src" [alt]="current()?.displayFilename || 'Image'" />
          @if (large()) { <p class="note">Large images are scaled to fit.</p> }
        } @else if (failed()) {
          <aura-error-state compact [headingLevel]="3" title="Couldn't load the preview." message="The image is still in your library." (retry)="load()" />
        } @else {
          <aura-loading-state label="Loading preview…" skeleton="card" [count]="1" />
        }
      </div>
      <div dialogActions>
        @if (url(); as src) {
          <a auraButton variant="secondary" icon="external-link" [href]="src" target="_blank" rel="noopener">Open full size</a>
        }
        <button auraButton type="button" variant="primary" (click)="close()">Close</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .preview-body { align-items: center; display: flex; flex-direction: column; gap: var(--space-3); min-height: 120px; }
    .preview-image { background: var(--surface-sunken); border-radius: var(--r-md); display: block; max-height: min(64dvh, 640px); max-width: 100%; object-fit: contain; }
    .note, .removed { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .removed { align-self: stretch; background: var(--surface-subtle); border: 1px dashed var(--border); border-radius: var(--r-md); padding: var(--space-6); text-align: center; }
  `],
})
export class ImagePreviewDialogComponent implements OnDestroy {
  private readonly attachments = inject(ConversationAttachmentStore);

  /** The image to show; null keeps the dialog closed. */
  @Input() set image(value: PreviewableImage | null) { this.current.set(value); }
  /** Emitted when the user closes the preview (Close, ×, Escape or the scrim). */
  @Output() readonly closed = new EventEmitter<void>();

  readonly current = signal<PreviewableImage | null>(null);

  readonly url = signal<string | null>(null);
  readonly failed = signal(false);
  readonly meta = computed(() => {
    const image = this.current();
    if (!image) return null;
    return [fileTypeLabel(image.mediaType, image.displayFilename), formatBytes(image.byteCount)].filter(Boolean).join(' · ');
  });
  readonly large = computed(() => {
    const image = this.current();
    return Math.max(image?.width ?? 0, image?.height ?? 0) > LARGE_SIDE;
  });
  private request = 0;

  constructor() {
    effect(() => {
      const image = this.current();
      untracked(() => {
        this.release();
        if (image && image.availability === 'available') void this.load();
      });
    });
  }

  async load(): Promise<void> {
    const image = this.current();
    if (!image || image.availability !== 'available') return;
    const request = ++this.request;
    this.failed.set(false);
    const url = await this.attachments.preview(image.sourceId).catch(() => null);
    if (request !== this.request) { if (url) this.attachments.revokePreview(url); return; }
    if (!url) { this.failed.set(true); return; }
    this.url.set(url);
  }

  close(): void {
    this.release();
    this.closed.emit();
  }

  ngOnDestroy(): void { this.release(); }

  private release(): void {
    this.request += 1;
    const url = this.url();
    if (url) this.attachments.revokePreview(url);
    this.url.set(null);
    this.failed.set(false);
  }
}
