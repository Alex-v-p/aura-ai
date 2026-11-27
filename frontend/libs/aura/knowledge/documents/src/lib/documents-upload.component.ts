import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Output, computed, effect, inject, signal, ViewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraToastService, ButtonComponent, IconComponent, PillComponent, TruncateComponent, type AuraPillTone } from '@aura/shared/ui';
import { DOCUMENT_ACCEPT, DOCUMENT_QUEUE_VISIBLE, documentBadge, documentRejectionCopy, formatDocumentSize, type DocumentBadge, type DocumentUploadItem } from './documents-models';
import { DocumentsStore } from './documents-store';

/** What a queue row shows and offers (FILE-03 state table). */
export type UploadRowKind = 'starting' | 'uploading' | 'waiting' | 'reading' | 'ready' | 'duplicate' | 'canceled' | 'unreadable' | 'interrupted' | 'refused';

export interface UploadRow {
  readonly item: DocumentUploadItem;
  readonly kind: UploadRowKind;
  readonly badge: DocumentBadge;
  readonly pill: string;
  readonly tone: AuraPillTone;
  readonly sub: string;
  readonly bar: 'determinate' | 'indeterminate' | null;
}

export interface RejectedRow {
  readonly item: DocumentUploadItem;
  readonly badge: DocumentBadge;
  readonly pill: string;
  readonly message: string;
}

const PILLS: Readonly<Record<UploadRowKind, { readonly label: string; readonly tone: AuraPillTone }>> = {
  starting: { label: 'Starting', tone: 'neutral' },
  uploading: { label: 'Uploading', tone: 'info' },
  waiting: { label: 'Waiting', tone: 'neutral' },
  reading: { label: 'Reading…', tone: 'info' },
  ready: { label: 'Ready', tone: 'success' },
  duplicate: { label: 'Already in your library', tone: 'neutral' },
  canceled: { label: 'Canceled', tone: 'neutral' },
  unreadable: { label: "Couldn't read this file", tone: 'danger' },
  interrupted: { label: 'Upload failed', tone: 'danger' },
  refused: { label: "Can't add this file", tone: 'danger' },
};

/** Fallback reason lines (board copy) when the store has no message yet. */
const DEFAULT_MESSAGES: Readonly<Partial<Record<UploadRowKind, string>>> = {
  waiting: 'uploaded, waiting its turn to be read',
  reading: 'Aura is reading the text',
  ready: 'ready to use in chat',
  duplicate: 'you already have this file, so nothing new was added',
  canceled: 'upload canceled',
  unreadable: "uploaded, but Aura couldn't read the text",
  interrupted: 'the upload was interrupted. Check your connection and try again.',
  refused: 'Aura could not add this file.',
};

/** What the live region says for a row: the rejection pill, else the row's state pill. */
function announceLabel(item: DocumentUploadItem): string {
  return item.state === 'failed' && item.rejection ? documentRejectionCopy(item.rejection, item.filename, item.byteCount).pill : PILLS[uploadRowKind(item)].label;
}

export function uploadRowKind(item: DocumentUploadItem): UploadRowKind {
  switch (item.state) {
    case 'validating':
    case 'creating': return 'starting';
    case 'uploading': return 'uploading';
    case 'queued': return 'waiting';
    case 'processing': return 'reading';
    case 'ready': return 'ready';
    case 'duplicate': return 'duplicate';
    case 'canceled': return 'canceled';
    default: return item.failure ? 'unreadable' : item.file ? 'interrupted' : 'refused';
  }
}

export function uploadRow(item: DocumentUploadItem): UploadRow {
  const kind = uploadRowKind(item);
  const size = formatDocumentSize(item.byteCount);
  const progress = Math.max(0, Math.min(100, Math.round(item.progress)));
  const reason = kind === 'starting' ? 'getting ready to upload…' : kind === 'uploading' ? `${progress}% uploaded` : (item.message ?? DEFAULT_MESSAGES[kind] ?? '');
  return {
    item, kind, badge: documentBadge(item.mediaType, item.filename), pill: PILLS[kind].label, tone: PILLS[kind].tone,
    // A file the server refused was never stored, so the board shows only the reason.
    sub: kind === 'refused' ? reason : `${size} · ${reason}`,
    bar: kind === 'starting' || kind === 'uploading' ? 'determinate' : kind === 'reading' ? 'indeterminate' : null,
  };
}

/** Header count: "N need you", else "X of Y done"; null when only canceled or duplicate rows remain. */
export function uploadsCount(rows: ReadonlyArray<UploadRow>): string | null {
  const needYou = rows.filter((row) => row.kind === 'unreadable' || row.kind === 'interrupted' || row.kind === 'refused').length;
  if (needYou) return `${needYou} need you`;
  if (rows.every((row) => row.kind === 'canceled' || row.kind === 'duplicate')) return null;
  const counted = rows.filter((row) => row.kind !== 'canceled');
  const done = counted.filter((row) => row.kind === 'ready' || row.kind === 'duplicate').length;
  return `${done} of ${counted.length} done`;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** FILE-02/03: drop zone, upload queue with per-file progress, rejected files, "N files added" toast. */
@Component({
  selector: 'aura-documents-upload',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, PillComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './documents-upload.component.html',
  styleUrl: './documents-upload.component.css',
})
export class DocumentsUploadComponent {
  readonly store = inject(DocumentsStore);
  private readonly toast = inject(AuraToastService);
  /** Toast action "Show them": the page scrolls to and focuses the files section. */
  @Output() readonly showFiles = new EventEmitter<void>();
  /** Delete on an uploaded-but-unreadable queue row; the page opens the drawer and its confirm dialog. */
  @Output() readonly deleteRequested = new EventEmitter<string>();

  readonly accept = DOCUMENT_ACCEPT;
  readonly visibleLimit = DOCUMENT_QUEUE_VISIBLE;
  @ViewChild('picker', { static: true }) private readonly picker?: ElementRef<HTMLInputElement>;

  readonly dragging = signal(false);
  /** Files in the current drag, when the browser tells us (null = unknown). */
  readonly dragCount = signal<number | null>(null);
  private dragDepth = 0;

  readonly showAll = signal(false);
  readonly announcement = signal('');

  readonly rejected = computed<ReadonlyArray<RejectedRow>>(() => this.store.uploads()
    .flatMap((item) => {
      if (item.state !== 'failed' || !item.rejection) return [];
      const copy = documentRejectionCopy(item.rejection, item.filename, item.byteCount);
      return [{ item, badge: documentBadge(item.mediaType, item.filename), pill: copy.pill, message: copy.message }];
    }));
  readonly rows = computed<ReadonlyArray<UploadRow>>(() => this.store.uploads().filter((item) => !(item.state === 'failed' && item.rejection)).map(uploadRow));
  readonly visibleRows = computed(() => this.showAll() ? this.rows() : this.rows().slice(0, DOCUMENT_QUEUE_VISIBLE));
  readonly hiddenCount = computed(() => Math.max(0, this.rows().length - DOCUMENT_QUEUE_VISIBLE));
  readonly count = computed(() => uploadsCount(this.rows()));
  readonly rejectedTitle = computed(() => `Couldn't add ${plural(this.rejected().length, 'file', 'files')}`);
  readonly dropTitle = computed(() => { const count = this.dragCount(); return count ? `Drop to add ${plural(count, 'file', 'files')}` : 'Drop to add files'; });
  readonly moreLabel = computed(() => `Show ${this.hiddenCount()} more ${this.hiddenCount() === 1 ? 'upload' : 'uploads'}`);

  /** Last announced pill per upload key, so the live region speaks only on state changes, never per percent. */
  private readonly announced = new Map<string, string>();

  constructor() {
    // The page is rebuilt on every drawer open/close; rows that already exist were announced before, so
    // seed their current state silently and announce only transitions that happen from now on.
    for (const item of this.store.uploads()) this.announced.set(item.key, announceLabel(item));
    effect(() => {
      const items = this.store.uploads();
      const changes: string[] = [];
      const seen = new Set<string>();
      for (const item of items) {
        seen.add(item.key);
        const label = announceLabel(item);
        if (this.announced.get(item.key) !== label) { this.announced.set(item.key, label); changes.push(`${item.filename}: ${label}`); }
      }
      for (const key of [...this.announced.keys()]) if (!seen.has(key)) this.announced.delete(key);
      if (changes.length) this.announcement.set(changes.length > 3 ? `${changes.length} uploads changed.` : changes.join('. '));
    });
  }

  /** Opens the OS file picker (header "Upload files", empty-state "Upload your first file"). */
  openPicker(): void { this.picker?.nativeElement.click(); }

  onPicked(input: HTMLInputElement): void {
    const files = Array.from(input.files ?? []);
    input.value = '';
    void this.addFiles(files);
  }

  onDragEnter(event: DragEvent): void {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    this.dragDepth += 1;
    if (this.dragDepth === 1) {
      const items = event.dataTransfer?.items;
      const count = items ? Array.from(items).filter((item) => item.kind === 'file').length : 0;
      this.dragCount.set(count || null);
    }
    this.dragging.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    if (!this.dragging()) this.dragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    if (!carriesFiles(event)) return;
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) this.endDrag();
  }

  onDrop(event: DragEvent): void {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    this.endDrag();
    void this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  toggleShowAll(): void { this.showAll.update((value) => !value); }
  cancel(row: UploadRow): void { this.store.cancelUpload(row.item.key); }
  retry(row: UploadRow): void { this.store.retryUpload(row.item.key); }
  remove(item: DocumentUploadItem): void { this.store.removeUpload(item.key); }
  requestDelete(row: UploadRow): void { if (row.item.documentId) this.deleteRequested.emit(row.item.documentId); }

  /** Sends one batch to the store; the toast shows only when every file of the batch was accepted. */
  async addFiles(files: ReadonlyArray<File>): Promise<void> {
    if (!files.length) return;
    const results = await Promise.all(files.map((file) => this.store.upload(file)));
    if (!results.every(Boolean)) return;
    this.toast.show({ message: files.length === 1 ? '1 file added.' : `${files.length} files added.`, actionLabel: 'Show them', action: () => this.showFiles.emit() });
  }

  private endDrag(): void { this.dragDepth = 0; this.dragging.set(false); this.dragCount.set(null); }
}

function carriesFiles(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  return !!types && Array.from(types).includes('Files');
}
