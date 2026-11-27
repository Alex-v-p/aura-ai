import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Injector, Input, OnChanges, Output, SimpleChanges, ViewChild,
  afterNextRender, computed, effect, inject, signal, untracked,
} from '@angular/core';
import {
  ButtonComponent, DialogComponent, DrawerComponent, EmptyStateComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { NgTemplateOutlet } from '@angular/common';
import type { DocumentDetail } from '@aura/aura-api-client';
import { DocumentsStore } from './documents-store';
import {
  DOCUMENT_PREVIEW_MAX_CHARS, documentBadge, documentFailureReason, documentStatusPill, documentTypeName, formatDocumentSize,
  type DocumentBadge, type DocumentFailureReason,
} from './documents-models';

const LONG_DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "12 November 2026, 09:14"; empty when the timestamp can't be read. */
export function documentDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${LONG_DATE.format(date)}, ${TIME.format(date)}`;
}

/** "48,210" regardless of the browser locale, matching the boards. */
export function documentCount(value: number): string { return value.toLocaleString('en-GB'); }

/** FILE-06..11: detail drawer, text Aura read, delete dialog, deleting / couldn't read / not found / no permission. */
@Component({
  selector: 'aura-documents-detail',
  standalone: true,
  imports: [NgTemplateOutlet, ButtonComponent, DialogComponent, DrawerComponent, EmptyStateComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './documents-detail.component.html',
  styleUrl: './documents-detail.component.css',
})
export class DocumentsDetailComponent implements OnChanges {
  readonly store = inject(DocumentsStore);
  private readonly injector = inject(Injector);
  /** Route `:id`; the drawer is open while set. The page already calls store.loadDetail(id). */
  @Input() documentId: string | null = null;
  /** When it equals the loaded file's id, open the "Delete …?" dialog once, then emit deleteIntentHandled. */
  @Input() confirmDeleteFor: string | null = null;
  @Output() readonly deleteIntentHandled = new EventEmitter<void>();
  /** Close / Back to Files: the page navigates to /documents. */
  @Output() readonly closed = new EventEmitter<void>();

  @ViewChild('deletingBox', { read: ElementRef }) private deletingBox?: ElementRef<HTMLElement>;

  readonly previewLimit = documentCount(DOCUMENT_PREVIEW_MAX_CHARS);
  private readonly id = signal<string | null>(null);
  private readonly intent = signal<string | null>(null);
  /** The delete confirmation (FILE-08). */
  readonly dialogOpen = signal(false);
  /** Set after "Try reading again" was accepted in this drawer, for "Trying again." and the success line. */
  readonly retriedId = signal<string | null>(null);

  /** The loaded file, only when it is the one the route asks for. */
  readonly detail = computed<DocumentDetail | null>(() => { const selected = this.store.selected(); return selected && selected.id === this.id() ? selected : null; });
  readonly view = computed<'denied' | 'not-found' | 'error' | 'loaded' | 'loading'>(() => {
    if (this.store.permissionDenied()) return 'denied';
    if (this.store.detailNotFound()) return 'not-found';
    if (this.detail()) return 'loaded';
    if (this.store.detailError()) return 'error';
    return 'loading';
  });
  readonly badge = computed<DocumentBadge | null>(() => { const detail = this.detail(); return detail ? documentBadge(detail.mediaType, detail.filename) : null; });
  readonly reason = computed<DocumentFailureReason | null>(() => { const detail = this.detail(); return detail?.status === 'failed' && detail.failure ? documentFailureReason(detail.failure) : detail?.status === 'failed' ? documentFailureReason({ code: 'unknown', retryable: false }) : null; });
  readonly retrying = computed(() => { const detail = this.detail(); return !!detail && this.retriedId() === detail.id && (detail.status === 'queued' || detail.status === 'processing'); });
  readonly retrySucceeded = computed(() => { const detail = this.detail(); return !!detail && this.retriedId() === detail.id && detail.status === 'ready'; });
  readonly pill = computed(() => {
    const detail = this.detail();
    if (!detail) return null;
    if (this.retrying()) return { label: 'Reading…', tone: 'info' as const };
    return documentStatusPill(detail.status);
  });
  readonly statusNote = computed(() => { const status = this.detail()?.status; return status === 'ready' ? 'Searchable in chat' : status === 'failed' ? 'Not searchable' : ''; });
  readonly showBar = computed(() => this.detail()?.status === 'processing' || this.retrying());
  readonly downloading = computed(() => this.store.downloadProgress() !== null);
  readonly dialogTitle = computed(() => `Delete "${this.detail()?.filename ?? ''}"?`);

  private lastStatus: { id: string; status: DocumentDetail['status'] } | null = null;

  /** A Delete asked for from a list or queue row opens the confirmation once the file is loaded. */
  private readonly intentEffect = effect(() => {
    const intent = this.intent();
    const detail = this.detail();
    if (!intent || !detail || detail.id !== intent) return;
    untracked(() => {
      if (detail.status !== 'deleting') this.openDelete();
      this.intent.set(null);
      this.deleteIntentHandled.emit();
    });
  });

  /** Polling turns a re-read file ready without a preview; load it then. */
  private readonly readyEffect = effect(() => {
    const detail = this.detail();
    if (!detail) { this.lastStatus = null; return; }
    const previous = this.lastStatus;
    this.lastStatus = { id: detail.id, status: detail.status };
    if (detail.status !== 'ready' || !previous || previous.id !== detail.id || previous.status === 'ready') return;
    untracked(() => { if (!this.store.preview() && !this.store.previewLoading()) void this.store.loadPreview(detail.id); });
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['documentId']) {
      const id = this.documentId;
      if (id !== this.id()) { this.retriedId.set(null); this.dialogOpen.set(false); }
      this.id.set(id);
    }
    if (changes['confirmDeleteFor']) this.intent.set(this.confirmDeleteFor);
  }

  typeName(detail: DocumentDetail): string { return documentTypeName(detail.mediaType); }
  size(detail: DocumentDetail): string { return formatDocumentSize(detail.byteCount); }
  dateTime(iso: string): string { return documentDateTime(iso); }
  count(value: number): string { return documentCount(value); }

  reloadDetail(): void { if (this.documentId) void this.store.loadDetail(this.documentId); }

  download(): void { const detail = this.detail(); if (detail && !this.downloading()) void this.store.download(detail.id, detail.filename); }

  async tryReadingAgain(): Promise<void> {
    const detail = this.detail();
    if (!detail || this.store.actionLoading()) return;
    const accepted = await this.store.retry(detail.id, detail.version);
    if (accepted) this.retriedId.set(detail.id);
  }

  openDelete(): void { this.store.deleteError.set(null); this.dialogOpen.set(true); }

  closeDelete(): void { if (!this.store.actionLoading()) this.dialogOpen.set(false); }

  async confirmDelete(): Promise<void> {
    const detail = this.detail();
    if (!detail || this.store.actionLoading()) return;
    const started = await this.store.remove(detail.id, detail.version);
    if (!started) return;
    this.dialogOpen.set(false);
    // After the dialog has closed (and restored focus), move focus to the "Deleting this file" box.
    afterNextRender({ write: () => this.deletingBox?.nativeElement.focus() }, { injector: this.injector });
  }
}
