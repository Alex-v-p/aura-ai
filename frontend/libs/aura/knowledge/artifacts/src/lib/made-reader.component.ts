import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import {
  AuraToastService,
  ButtonComponent,
  DialogComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import type { ActiveGeneratedArtifactDetail, GeneratedArtifactRevision } from '@aura/aura-api-client';
import { ArtifactsStore, type ArtifactDownloadError } from './artifacts-store';
import { renderArtifactMarkdown } from './artifact-markdown';
import { formatBytes, friendlyDate, isMarkdown, kindLabel, kindNoun } from './artifacts-view';

/** Download a version and confirm it with the 'Saved "…" to your downloads.' toast (MADE-08). */
export async function downloadWithToast(store: ArtifactsStore, toast: AuraToastService, revision?: number): Promise<void> {
  const result = await store.download(revision);
  if (result.ok && result.filename) toast.show({ message: `Saved "${result.filename}" to your downloads.`, tone: 'success' });
}

export const DOWNLOAD_ERROR_TITLES: Readonly<Record<ArtifactDownloadError, string>> = {
  unavailable: 'Download unavailable',
  mismatch: "The download didn't match what Aura saved",
};

/** The full view of a Made by Aura item: current version (Open full) or an older one (Advanced › View). */
@Component({
  selector: 'aura-made-reader',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, SkeletonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="!!state()" [title]="detail.title" [description]="kindLine()" size="lg" (closed)="close()">
      @if (state(); as reader) {
        <div class="reader">
          @if (!reader.current) {
            <aura-status-message tone="info" title="You're looking at an older version">
              <p class="banner-text">{{ olderNote() }}</p>
              <div class="banner-actions">
                <button auraButton type="button" size="sm" (click)="backToCurrent()">Back to the current version</button>
              </div>
            </aura-status-message>
          }

          @if (reader.loading) {
            <div class="body" aria-busy="true">
              <aura-skeleton width="60%" height="16px" />
              <aura-skeleton variant="text" [count]="3" />
              <span class="sr-only" role="status">Loading the full view</span>
            </div>
          } @else if (reader.error) {
            <div class="body">
              <p class="error-title">The preview couldn't be loaded.</p>
              @if (detail.capabilities.canDownload) { <p class="muted">The item itself is fine; you can still download it.</p> }
              <div class="banner-actions">
                <button auraButton type="button" size="sm" (click)="retry()">Try again</button>
              </div>
            </div>
          } @else if (markdown() !== null) {
            <div class="body md" [innerHTML]="markdown()"></div>
          } @else {
            <pre class="body plain">{{ text() }}</pre>
          }

          @if (store.downloadError(); as problem) {
            <aura-status-message tone="danger" live="assertive" [title]="downloadErrorTitles[problem]">
              <p class="banner-text">
                @if (problem === 'mismatch') {
                  Aura stopped it so you don't get a broken file. Try again; if it keeps happening, check Advanced › Integrity check.
                } @else {
                  Aura couldn't get the file right now. Try again.
                }
              </p>
              <div class="banner-actions">
                <button auraButton type="button" size="sm" [disabled]="store.downloading()" (click)="download()">Try again</button>
              </div>
            </aura-status-message>
          }

          <footer class="footer">
            <p class="note">{{ footerNote() }}</p>
            @if (detail.capabilities.canDownload) {
              <button auraButton type="button" variant="primary" icon="download" [busy]="store.downloading()" [disabled]="store.downloading()" (click)="download()">{{ downloadLabel() }}</button>
            }
          </footer>
        </div>
      }
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }

    .reader { display: flex; flex-direction: column; gap: var(--space-4); max-width: 760px; min-width: 0; }

    .body { color: var(--text); font: var(--text-body); line-height: 1.6; min-width: 0; overflow-wrap: anywhere; }
    .body[aria-busy='true'] { display: flex; flex-direction: column; gap: var(--space-3); }

    .plain { background: var(--surface-sunken); border-radius: var(--r-md); font: var(--text-meta); font-family: var(--font-mono); margin: 0; max-width: 100%; overflow-x: auto; padding: var(--space-4); white-space: pre-wrap; }

    .md ::ng-deep h1, .md ::ng-deep h2, .md ::ng-deep h3 { font: var(--text-card-title); font-size: 1.125rem; margin: var(--space-6) 0 var(--space-2); }
    .md ::ng-deep h4, .md ::ng-deep h5, .md ::ng-deep h6 { font: var(--text-label); font-size: 1rem; margin: var(--space-4) 0 var(--space-1); }
    .md > ::ng-deep :first-child { margin-top: 0; }
    .md ::ng-deep p, .md ::ng-deep ul, .md ::ng-deep ol, .md ::ng-deep blockquote, .md ::ng-deep pre, .md ::ng-deep table { margin: 0 0 var(--space-3); }
    .md ::ng-deep ul, .md ::ng-deep ol { padding-left: 1.25rem; }
    .md ::ng-deep blockquote { border-left: 3px solid var(--border); color: var(--text-muted); padding-left: var(--space-3); }
    .md ::ng-deep code { background: var(--surface-sunken); border-radius: 4px; font-family: var(--font-mono); font-size: .875em; padding: 0 4px; }
    .md ::ng-deep pre { background: var(--surface-sunken); border-radius: var(--r-sm); overflow-x: auto; padding: var(--space-3); }
    .md ::ng-deep pre code { background: transparent; padding: 0; }
    .md ::ng-deep table { border-collapse: collapse; display: block; max-width: 100%; overflow-x: auto; }
    .md ::ng-deep th, .md ::ng-deep td { border: 1px solid var(--border); padding: var(--space-1) var(--space-2); text-align: left; }
    .md ::ng-deep a { color: var(--accent-text); }

    .error-title { color: var(--danger-text); font-weight: 600; margin: 0 0 var(--space-1); }
    .muted { color: var(--text-muted); margin: 0; }

    .banner-text { margin: 0; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }

    .footer { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; padding-top: var(--space-4); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; min-width: 0; }

    @media (max-width: 760px) {
      .footer { align-items: stretch; flex-direction: column; }
      .footer button { width: 100%; }
    }
  `],
})
export class MadeReaderComponent {
  readonly store = inject(ArtifactsStore);
  private readonly toast = inject(AuraToastService);
  private readonly item = signal<ActiveGeneratedArtifactDetail | null>(null);
  readonly downloadErrorTitles = DOWNLOAD_ERROR_TITLES;

  @Input({ required: true })
  set detail(value: ActiveGeneratedArtifactDetail) { this.item.set(value); }
  get detail(): ActiveGeneratedArtifactDetail { return this.item() as ActiveGeneratedArtifactDetail; }

  readonly state = computed(() => {
    const reader = this.store.reader();
    const item = this.item();
    return reader && item ? reader : null;
  });

  /** The revision on screen (current from the detail, older ones from the version list). */
  readonly revision = computed<GeneratedArtifactRevision | null>(() => {
    const reader = this.state();
    const item = this.item();
    if (!reader || !item) return null;
    if (reader.revision === item.currentRevision) return item.revision;
    return this.store.revisions().find((entry) => entry.revision === reader.revision) ?? null;
  });

  readonly kindLine = computed(() => {
    const reader = this.state();
    const item = this.item();
    if (!reader || !item) return '';
    const revision = this.revision();
    const size = revision ? ` · ${formatBytes(revision.byteCount)}` : '';
    const version = reader.current ? `version ${reader.revision} (current)` : `version ${reader.revision} of ${item.currentRevision}`;
    return `${kindLabel(item.kind)} · ${version}${size}`;
  });

  /** "Version 1 from today 11:18. The current version is 2, from 11:20." */
  readonly olderNote = computed(() => {
    const reader = this.state();
    const item = this.item();
    if (!reader || reader.current || !item) return '';
    const now = new Date();
    const older = this.revision();
    const olderWhen = older ? friendlyDate(older.createdAt, now, true) : '';
    let currentWhen = friendlyDate(item.revision.createdAt, now, true);
    if (olderWhen.startsWith('today ') && currentWhen.startsWith('today ')) currentWhen = currentWhen.slice('today '.length);
    const from = olderWhen ? ` from ${olderWhen}` : '';
    const currentFrom = currentWhen ? `, from ${currentWhen}` : '';
    return `Version ${reader.revision}${from}. The current version is ${item.currentRevision}${currentFrom}.`;
  });

  readonly text = computed(() => this.state()?.preview?.text ?? '');
  readonly markdown = computed(() => {
    const preview = this.state()?.preview;
    return preview && isMarkdown(preview.mediaType) ? renderArtifactMarkdown(preview.text) : null;
  });

  readonly footerNote = computed(() => {
    const reader = this.state();
    const item = this.item();
    if (!reader?.preview || !item) return '';
    const noun = kindNoun(item.kind);
    if (reader.preview.truncated) return 'Showing the start.';
    return reader.current ? `Complete ${noun}.` : `Complete preview of version ${reader.revision}.`;
  });

  readonly downloadLabel = computed(() => {
    const reader = this.state();
    if (this.store.downloading()) return 'Downloading…';
    return !reader || reader.current ? 'Download' : `Download version ${reader.revision}`;
  });

  close(): void { this.store.closeReader(); }

  retry(): void { const reader = this.state(); if (reader) void this.store.openReader(reader.revision); }

  backToCurrent(): void { void this.store.openReader(); }

  download(): void {
    const reader = this.state();
    if (!reader) return;
    void downloadWithToast(this.store, this.toast, reader.current ? undefined : reader.revision);
  }
}
