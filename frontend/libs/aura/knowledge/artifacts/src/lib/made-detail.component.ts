import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AuraPreferencesService,
  AuraToastService,
  ButtonComponent,
  IconComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import type { ActiveGeneratedArtifactDetail, GeneratedArtifactRevision } from '@aura/aura-api-client';
import { ArtifactsStore } from './artifacts-store';
import { renderArtifactMarkdown } from './artifact-markdown';
import {
  DRAWER_PREVIEW_CHARS,
  fileKindLabel,
  formatBytes,
  friendlyDate,
  isMarkdown,
  kindLabel,
  madeFrom,
  shortHash,
  shortId,
} from './artifacts-view';
import { DOWNLOAD_ERROR_TITLES, MadeReaderComponent, downloadWithToast } from './made-reader.component';

/** Versions listed before 'Show N older versions'. */
const VISIBLE_VERSIONS = 3;
/** The drawer only shows the start, so it renders a bounded slice of long previews. */
const DRAWER_RENDER_CHARS = 4000;

interface VersionRow {
  readonly revision: number;
  readonly current: boolean;
  readonly meta: string;
}

/**
 * Made by Aura item detail inside the page's drawer (MADE-03/04/05/08): kind, where it came
 * from, preview, Download and Delete, and Advanced (versions, integrity, origin, cleanup).
 * The drawer renders the title; this starts with the kind label.
 */
@Component({
  selector: 'aura-made-detail',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent, MadeReaderComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="detail" [class.phone]="phone()">
      <div class="head">
        <span class="kind">{{ kind() }}</span>
        <p class="made-from">
          @if (from(); as source) {
            Made from
            @if (source.link) { <a [routerLink]="source.link">{{ source.label }}</a> } @else { {{ source.label }} }
            ·
          }
          updated {{ updated() }}
        </p>
      </div>

      <section class="preview-section" aria-labelledby="made-preview-heading">
        <div class="preview-head">
          <h3 id="made-preview-heading" class="label">Preview</h3>
          @if (detail.capabilities.canPreview && preview()) {
            @if (previewLong()) {
              <span class="preview-state">Showing the start · <button type="button" class="linkbtn" (click)="openFull()">Open full</button></span>
            } @else {
              <span class="preview-state">Complete</span>
            }
          }
        </div>

        @if (!detail.capabilities.canPreview) {
          <div class="preview"><p class="muted">There's no preview for this item. Download it to open it.</p></div>
        } @else if (store.previewError()) {
          <div class="preview">
            <p class="error-title">The preview couldn't be loaded.</p>
            <p class="muted">The item itself is fine; you can still download it.</p>
            <div class="inline-actions">
              <button auraButton type="button" size="sm" (click)="retryPreview()">Try again</button>
            </div>
          </div>
        } @else if (preview()) {
          @if (previewHtml() !== null) {
            <div class="preview md" [class.clamped]="previewLong()" [innerHTML]="previewHtml()"></div>
          } @else {
            <pre class="preview plain" [class.clamped]="previewLong()">{{ previewText() }}</pre>
          }
        } @else {
          <div class="preview" aria-busy="true">
            <aura-skeleton width="60%" height="14px" />
            <aura-skeleton width="90%" />
            <aura-skeleton width="80%" />
            <span class="sr-only" role="status">Loading preview</span>
          </div>
        }
      </section>

      @if (detail.capabilities.canDownload || detail.capabilities.canDelete) {
        <div class="actions">
          @if (detail.capabilities.canDownload) {
            <button auraButton type="button" class="download" [variant]="phone() ? 'primary' : 'secondary'" icon="download"
              [busy]="store.downloading()" [disabled]="store.downloading()" (click)="download()">
              {{ store.downloading() ? 'Downloading…' : 'Download' }}
            </button>
          }
          @if (detail.capabilities.canDelete) {
            <button auraButton type="button" class="delete" variant="ghost" icon="trash" (click)="requestDelete()">Delete</button>
          }
        </div>
        @if (store.downloadError(); as problem) {
          <aura-status-message class="download-error" tone="danger" live="assertive" [title]="downloadErrorTitles[problem]">
            <p class="banner-text">
              @if (problem === 'mismatch') {
                Aura stopped it so you don't get a broken file. Try again; if it keeps happening, check Advanced › Integrity check.
              } @else {
                Aura couldn't get the file right now. Try again.
              }
            </p>
            <div class="inline-actions">
              <button auraButton type="button" size="sm" [disabled]="store.downloading()" (click)="download()">Try again</button>
            </div>
          </aura-status-message>
        }
        @if (detail.capabilities.canDownload) { <p class="file-line">{{ fileLine() }}</p> }
      } @else {
        <p class="muted small">You can read this item, but not download or delete it.</p>
      }

      <details class="advanced">
        <summary><aura-icon class="chev" name="chevron-right" [size]="16" />Advanced <span class="summary-hint">Versions, checks, cleanup</span></summary>
        <div class="advanced-body">
          <section class="adv" aria-labelledby="made-versions-heading">
            <h4 id="made-versions-heading">Version history</h4>
            <ul class="versions">
              @for (row of visibleVersions(); track row.revision) {
                <li>
                  <span>@if (row.current) { <b>Version {{ row.revision }}</b> · current } @else { Version {{ row.revision }} }</span>
                  <span class="num version-meta">
                    {{ row.meta }}
                    @if (!row.current && detail.capabilities.canPreview) {
                      <button type="button" class="linkbtn" [attr.aria-label]="'View version ' + row.revision" (click)="viewVersion(row.revision)">View</button>
                    }
                  </span>
                </li>
              }
            </ul>
            @if (hiddenVersions() > 0) {
              <button auraButton type="button" variant="ghost" size="sm" class="start" (click)="showAllVersions.set(true)">
                Show {{ hiddenVersions() }} older {{ hiddenVersions() === 1 ? 'version' : 'versions' }}
              </button>
            }
          </section>

          <section class="adv" aria-labelledby="made-integrity-heading">
            <h4 id="made-integrity-heading">Integrity check</h4>
            @switch (store.integrity().status) {
              @case ('match') {
                <p class="pill-line"><aura-pill tone="success">Matches</aura-pill>The file is exactly what Aura saved.</p>
                <p class="mono">SHA-256 {{ shortSha() }}</p>
              }
              @case ('mismatch') {
                <p class="pill-line"><aura-pill tone="danger">Doesn't match</aura-pill>The file differs from what Aura saved.</p>
                <p class="small">Don't rely on this copy. Ask Aura to make it again from {{ remakeSource() }}.</p>
                <p class="mono">{{ mismatchLine() }}</p>
              }
              @case ('not-checked') {
                <p class="pill-line"><aura-pill tone="neutral">Not checked</aura-pill>This connection doesn't allow the check, so the file was saved without it.</p>
                <p class="mono">SHA-256 {{ shortSha() }}</p>
              }
              @default {
                <p class="mono">SHA-256 {{ shortSha() }}</p>
                @if (store.integrityCheckAvailable()) {
                  <p class="small muted">Aura checks the file against this each time you download it.</p>
                } @else {
                  <p class="small muted">Not checked: this connection doesn't allow it. Downloads still check the size.</p>
                }
              }
            }
          </section>

          <section class="adv" aria-labelledby="made-origin-heading">
            <h4 id="made-origin-heading">Where it came from</h4>
            <dl class="kv">
              @if (from(); as source) {
                <dt>{{ source.kind === 'research' ? 'Research' : 'Chat' }}</dt>
                <dd>
                  @if (source.link) {
                    <a [routerLink]="source.link">{{ source.kind === 'research' ? 'Open the research' : 'Open the chat' }}</a>
                  } @else {
                    {{ source.kind === 'research' ? 'A research' : 'A chat' }}
                  }
                </dd>
              }
              @if (preferences.showTechnicalDetails()) {
                @if (taskId(); as id) { <dt>Task</dt><dd class="mono">{{ id }}</dd> }
                @if (runId(); as id) { <dt>Run</dt><dd class="mono">{{ id }}</dd> }
              }
              @if (!from() && !(preferences.showTechnicalDetails() && (taskId() || runId()))) { <dt>Source</dt><dd class="muted">Not recorded</dd> }
            </dl>
          </section>

          <section class="adv" aria-labelledby="made-cleanup-heading">
            <h4 id="made-cleanup-heading">Cleanup</h4>
            @if (store.cleanupRunning(); as running) {
              <p class="small" role="status">{{ running === 'retry' ? 'Retrying cleanup…' : 'Checking cleanup status…' }}</p>
            } @else if (store.cleanupError()) {
              <aura-status-message tone="danger" live="assertive" title="Cleanup didn't finish">
                <p class="banner-text">Retry it, or check where it stands.</p>
                <div class="inline-actions">
                  <button auraButton type="button" size="sm" [disabled]="!detail.capabilities.canRetryCleanup || store.saving()" (click)="retryCleanup()">Retry cleanup</button>
                  <button auraButton type="button" size="sm" [disabled]="!detail.capabilities.canReconcileCleanup || store.saving()" (click)="reconcileCleanup()">Check cleanup status</button>
                </div>
              </aura-status-message>
            } @else {
              <p class="small">If a delete gets stuck, you can ask Aura to finish it or check where it stands.</p>
              <div class="inline-actions">
                <button auraButton type="button" size="sm" [disabled]="!detail.capabilities.canRetryCleanup || store.saving()" (click)="retryCleanup()">Retry cleanup</button>
                <button auraButton type="button" size="sm" [disabled]="!detail.capabilities.canReconcileCleanup || store.saving()" (click)="reconcileCleanup()">Check cleanup status</button>
              </div>
              @if (noCleanup()) { <p class="small muted">Nothing to clean up right now.</p> }
            }
          </section>
        </div>
      </details>
    </div>

    <aura-made-reader [detail]="detail" />
  `,
  styles: [`
    :host { display: block; min-width: 0; }

    .detail { display: flex; flex-direction: column; gap: var(--space-6); min-width: 0; }

    .head { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
    .kind { color: var(--accent-text); font: var(--text-nav-section); letter-spacing: .04em; text-transform: uppercase; }
    .made-from { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .made-from a, .kv a { color: var(--accent-text); }

    .preview-section { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .preview-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
    .label { color: var(--text-muted); font: var(--text-nav-section); letter-spacing: .06em; margin: 0; text-transform: uppercase; }
    .preview-state { color: var(--text-muted); font: var(--text-meta); font-size: .75rem; }

    .preview { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); box-sizing: border-box; color: var(--text); font: var(--text-meta); line-height: 1.55; margin: 0; max-width: 100%; min-width: 0; overflow-wrap: anywhere; padding: var(--space-4); position: relative; }
    .preview[aria-busy='true'] { display: flex; flex-direction: column; gap: var(--space-2); }
    .preview.clamped { max-height: 240px; overflow: hidden; }
    .preview.clamped::after { background: linear-gradient(to bottom, transparent, var(--surface-subtle)); bottom: 0; content: ''; height: 56px; left: 0; pointer-events: none; position: absolute; right: 0; }
    .plain { font-family: var(--font-mono); font-size: .75rem; white-space: pre-wrap; }

    .md ::ng-deep h1, .md ::ng-deep h2, .md ::ng-deep h3, .md ::ng-deep h4 { font: var(--text-label); font-size: .9375rem; margin: var(--space-3) 0 var(--space-1); }
    .md ::ng-deep h5, .md ::ng-deep h6 { font: var(--text-label); font-size: .8125rem; margin: var(--space-3) 0 var(--space-1); }
    .md > ::ng-deep :first-child { margin-top: 0; }
    .md ::ng-deep p, .md ::ng-deep ul, .md ::ng-deep ol, .md ::ng-deep blockquote, .md ::ng-deep pre, .md ::ng-deep table { margin: 0 0 var(--space-2); }
    .md ::ng-deep ul, .md ::ng-deep ol { padding-left: 1.25rem; }
    .md ::ng-deep code { background: var(--surface-sunken); border-radius: 4px; font-family: var(--font-mono); font-size: .875em; padding: 0 4px; }
    .md ::ng-deep pre { overflow-x: auto; }
    .md ::ng-deep table { border-collapse: collapse; display: block; max-width: 100%; overflow-x: auto; }
    .md ::ng-deep th, .md ::ng-deep td { border: 1px solid var(--border); padding: 2px var(--space-2); text-align: left; }
    .md ::ng-deep a { color: var(--accent-text); }

    .error-title { color: var(--danger-text); font-weight: 600; margin: 0 0 var(--space-1); }
    .muted { color: var(--text-muted); margin: 0; }
    .small { font: var(--text-meta); margin: 0; }

    .linkbtn { background: none; border: 0; border-radius: 4px; color: var(--accent-text); cursor: pointer; font: inherit; min-height: 24px; min-width: 24px; padding: 0 2px; text-decoration: underline; text-underline-offset: 2px; }
    .linkbtn:hover { color: var(--accent-hover); }
    .linkbtn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

    .actions { display: flex; gap: var(--space-2); }
    .actions > button { flex: 1 1 0; min-width: 0; }
    .actions .delete { color: var(--danger-text); }
    .download-error { margin-top: calc(-1 * var(--space-3)); }
    .banner-text { margin: 0; }
    .inline-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
    .file-line { color: var(--text-muted); font: var(--text-meta); font-size: .75rem; margin: calc(-1 * var(--space-4)) 0 0; }

    .advanced { border: 1px solid var(--border); border-radius: var(--r-md); min-width: 0; }
    .advanced > summary { align-items: baseline; border-radius: var(--r-md); cursor: pointer; display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); min-height: var(--control-height); padding: var(--space-2) var(--space-4); box-sizing: border-box; align-content: center; }
    .advanced > summary { list-style: none; }
    .advanced > summary::-webkit-details-marker { display: none; }
    .chev { align-self: center; color: var(--text-muted); transition: transform .15s; }
    .advanced[open] .chev { transform: rotate(90deg); }
    @media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
    .advanced > summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .summary-hint { color: var(--text-muted); font: var(--text-meta); }
    .advanced-body { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-4); }

    .adv { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .adv h4 { font: var(--text-label); font-size: .8125rem; margin: 0; }
    .start { align-self: flex-start; }

    .versions { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .versions li { align-items: center; border-top: 1px solid var(--border); color: var(--text-muted); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-1) var(--space-3); justify-content: space-between; min-height: 32px; padding: var(--space-1) 0; }
    .versions li:first-child { border-top: 0; }
    .versions b { color: var(--text); font-weight: 600; }
    .version-meta { align-items: center; display: inline-flex; gap: var(--space-2); }

    .pill-line { align-items: center; display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-2); margin: 0; }
    .mono { font-family: var(--font-mono); font-size: .75rem; margin: 0; overflow-wrap: anywhere; }

    .kv { display: grid; font: var(--text-meta); gap: var(--space-1) var(--space-3); grid-template-columns: 90px minmax(0, 1fr); margin: 0; }
    .kv dt { color: var(--text-muted); }
    .kv dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }

    @media (pointer: coarse) {
      .linkbtn { min-height: 44px; }
    }

    /* Phone: the drawer is a full sheet (W2LibMadeDetailPhone). Download is the full-width primary
       action and Delete moves below Advanced. */
    @media (max-width: 760px) {
      .detail { gap: var(--space-4); }
      .actions { display: contents; }
      .head { order: 1; }
      .preview-section { order: 2; }
      .download { order: 3; width: 100%; }
      .download-error { order: 4; margin-top: 0; }
      .file-line { order: 5; margin-top: calc(-1 * var(--space-2)); }
      .advanced { order: 6; }
      .delete { align-self: flex-start; order: 7; }
      .detail > .muted { order: 5; }
    }
  `],
})
export class MadeDetailComponent {
  readonly store = inject(ArtifactsStore);
  private readonly toast = inject(AuraToastService);
  /** Task and Run ids show only with Settings › Advanced › "Show technical details". */
  readonly preferences = inject(AuraPreferencesService);
  private readonly item = signal<ActiveGeneratedArtifactDetail | null>(null);

  @Input({ required: true })
  set detail(value: ActiveGeneratedArtifactDetail) {
    if (this.item()?.id !== value.id) this.showAllVersions.set(false);
    this.item.set(value);
  }
  get detail(): ActiveGeneratedArtifactDetail { return this.item() as ActiveGeneratedArtifactDetail; }

  @Output() readonly deleteRequested = new EventEmitter<void>();

  readonly downloadErrorTitles = DOWNLOAD_ERROR_TITLES;
  /** ≤760px: the drawer is a full sheet and Download becomes the full-width primary action. */
  readonly phone = signal(false);
  readonly showAllVersions = signal(false);

  readonly kind = computed(() => { const item = this.item(); return item ? kindLabel(item.kind) : ''; });
  readonly from = computed(() => { const item = this.item(); return item ? madeFrom(item) : null; });
  readonly updated = computed(() => { const item = this.item(); return item ? friendlyDate(item.updatedAt, new Date(), true) : ''; });

  /** The loaded preview, only when it belongs to this item. */
  readonly preview = computed(() => {
    const preview = this.store.preview();
    const item = this.item();
    return preview && item && preview.artifactId === item.id ? preview : null;
  });
  readonly previewLong = computed(() => {
    const preview = this.preview();
    return !!preview && (preview.truncated || preview.text.length > DRAWER_PREVIEW_CHARS);
  });
  readonly previewHtml = computed(() => {
    const preview = this.preview();
    return preview && isMarkdown(preview.mediaType) ? renderArtifactMarkdown(preview.text.slice(0, DRAWER_RENDER_CHARS)) : null;
  });
  readonly previewText = computed(() => this.preview()?.text.slice(0, DRAWER_RENDER_CHARS) ?? '');

  readonly fileLine = computed(() => {
    const item = this.item();
    return item ? `Downloads as a ${fileKindLabel(item.revision.mediaType)} (${formatBytes(item.revision.byteCount)}).` : '';
  });

  readonly versions = computed<ReadonlyArray<VersionRow>>(() => {
    const item = this.item();
    if (!item) return [];
    const now = new Date();
    const list: GeneratedArtifactRevision[] = [...this.store.revisions()];
    if (!list.some((entry) => entry.revision === item.currentRevision)) list.push(item.revision);
    return list
      .sort((a, b) => b.revision - a.revision)
      .map((entry) => ({
        revision: entry.revision,
        current: entry.revision === item.currentRevision,
        meta: [friendlyDate(entry.createdAt, now), formatBytes(entry.byteCount)].filter(Boolean).join(' · '),
      }));
  });
  readonly visibleVersions = computed(() => (this.showAllVersions() ? this.versions() : this.versions().slice(0, VISIBLE_VERSIONS)));
  readonly hiddenVersions = computed(() => (this.showAllVersions() ? 0 : Math.max(0, this.versions().length - VISIBLE_VERSIONS)));

  readonly shortSha = computed(() => { const item = this.item(); return item ? shortHash(item.revision.sha256) : ''; });
  readonly mismatchLine = computed(() => {
    const integrity = this.store.integrity();
    if (integrity.status !== 'mismatch') return '';
    return `Expected SHA-256 ${shortHash(integrity.expected, 12)} · got ${integrity.actual ? shortHash(integrity.actual, 10) : 'an unreadable file'}`;
  });
  readonly remakeSource = computed(() => (this.from()?.kind === 'chat' ? 'the chat' : 'the research'));

  readonly taskId = computed(() => { const id = this.item()?.lineage.taskId; return id ? shortId(id) : null; });
  readonly runId = computed(() => { const id = this.item()?.lineage.runId; return id ? shortId(id) : null; });

  readonly noCleanup = computed(() => {
    const caps = this.item()?.capabilities;
    return !caps || (!caps.canRetryCleanup && !caps.canReconcileCleanup);
  });

  constructor() {
    const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 760px)') : null;
    if (query) {
      this.phone.set(query.matches);
      const listener = (event: MediaQueryListEvent) => this.phone.set(event.matches);
      query.addEventListener('change', listener);
      inject(DestroyRef).onDestroy(() => query.removeEventListener('change', listener));
    }
  }

  download(): void { void downloadWithToast(this.store, this.toast); }

  openFull(): void { void this.store.openReader(); }

  viewVersion(revision: number): void { void this.store.openReader(revision); }

  retryPreview(): void { void this.store.retryPreview(); }

  retryCleanup(): void { void this.store.retryCleanup(); }

  reconcileCleanup(): void { void this.store.reconcileCleanup(); }

  requestDelete(): void { if (this.detail.capabilities.canDelete) this.deleteRequested.emit(); }
}
