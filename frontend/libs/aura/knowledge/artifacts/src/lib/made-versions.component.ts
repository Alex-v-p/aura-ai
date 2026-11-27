import { ChangeDetectionStrategy, Component, ElementRef, Input, ViewChild, computed, inject, signal } from '@angular/core';
import { diffSides, type DiffSides } from '@aura/aura/interaction/personas';
import {
  AuraInputDirective,
  AuraToastService,
  ButtonComponent,
  DialogComponent,
  FieldComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import type { ActiveGeneratedArtifactDetail, GeneratedArtifactRevision } from '@aura/aura-api-client';
import { ArtifactsStore } from './artifacts-store';
import { formatBytes, friendlyDate, revisionOrigin } from './artifacts-view';

/** Versions listed before 'Show N older versions'. */
export const VERSIONS_PAGE = 10;

export interface VersionListRow {
  readonly revision: number;
  readonly current: boolean;
  readonly when: string;
  readonly origin: string;
  readonly size: string;
}

interface Comparison {
  readonly left: number;
  readonly right: number;
  readonly diff: DiffSides;
  readonly partial: boolean;
}

type CompareState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly comparison: Comparison };

/** A restore that didn't happen: refused, unanswered, or met a newer version (the item was reloaded). */
export interface RestoreProblem {
  readonly revision: number;
  readonly kind: 'failed' | 'unknown' | 'conflict';
}

export const RESTORE_PROBLEM_TEXT: Record<RestoreProblem['kind'], string> = {
  failed: "Aura couldn't save it right now. Nothing changed.",
  unknown: "Aura couldn't confirm the restore. Try again; it won't restore twice.",
  conflict: 'This item changed since you opened it. Aura reloaded it; try again.',
};

let nextVersionsId = 0;

/** Every version of an item with its date and what made it, newest first (current version included). */
export function versionRows(detail: ActiveGeneratedArtifactDetail, revisions: ReadonlyArray<GeneratedArtifactRevision>, now = new Date()): VersionListRow[] {
  const list = [...revisions];
  if (!list.some((entry) => entry.revision === detail.currentRevision)) list.push(detail.revision);
  return list
    .sort((a, b) => b.revision - a.revision)
    .map((entry) => ({
      revision: entry.revision,
      current: entry.revision === detail.currentRevision,
      when: friendlyDate(entry.createdAt, now),
      origin: revisionOrigin(entry, list),
      size: formatBytes(entry.byteCount),
    }));
}

/**
 * Made by Aura › item › Versions (MADE-10, board MadeByAuraVersions): every version with when and
 * what made it, View, Compare any two (word diff shared with Personalities), and "Restore this
 * version", which saves that content as a new latest version. Nothing in the history is removed.
 */
@Component({
  selector: 'aura-made-versions',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, PillComponent, SkeletonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="versions">
      @if (problem(); as issue) {
        <aura-status-message class="problem" tone="danger" live="assertive" [title]="problemTitle(issue)">
          <p class="banner-text">{{ problemText[issue.kind] }}</p>
          @if (issue.kind !== 'conflict') {
            <div class="inline-actions">
              <button auraButton type="button" size="sm" [disabled]="store.saving()" [busy]="store.saving()" (click)="retryRestore()">Try again</button>
            </div>
          }
        </aura-status-message>
      }

      <ol class="list" [attr.aria-label]="'Versions of ' + (detail.title || 'this item')">
        @for (row of shown(); track row.revision) {
          <li class="row" [attr.data-revision]="row.revision">
            <div class="top">
              <b>Version {{ row.revision }}</b>
              @if (row.current) { <aura-pill tone="accent" [dot]="false">Current</aura-pill> }
            </div>
            <p class="meta">{{ metaLine(row) }}</p>
            @if (detail.capabilities.canPreview || (!row.current && canRestore())) {
              <div class="row-actions">
                @if (detail.capabilities.canPreview) {
                  <button type="button" class="linkbtn" [attr.aria-label]="'View version ' + row.revision" (click)="view(row.revision)">View</button>
                }
                @if (!row.current && canRestore()) {
                  <button type="button" class="linkbtn" [attr.aria-label]="'Restore this version (version ' + row.revision + ')'" [disabled]="store.saving()" (click)="askRestore(row.revision)">Restore this version</button>
                }
              </div>
            }
          </li>
        }
      </ol>
      @if (rows().length === 1) { <p class="fine">Only one version so far.</p> }
      @if (hidden() > 0) {
        <button auraButton type="button" variant="ghost" size="sm" class="start" (click)="limit.set(rows().length)">
          Show {{ hidden() }} older {{ hidden() === 1 ? 'version' : 'versions' }}
        </button>
      }
      @if (rows().length > 1) {
        <button auraButton type="button" variant="secondary" size="sm" class="start" (click)="openCompare()">Compare versions</button>
      }
      <p class="fine">Restoring never deletes anything: Aura adds the old content as a new version.</p>
    </div>

    <aura-dialog [open]="compareOpen()" title="Compare versions" size="lg" (closed)="closeCompare()">
      <div class="pickers">
        <aura-field label="Compare" [for]="leftId">
          <select auraInput [id]="leftId" (change)="pick('left', $event)">
            @for (row of rows(); track row.revision) { <option [value]="row.revision" [selected]="row.revision === leftPick()">{{ optionLabel(row) }}</option> }
          </select>
        </aura-field>
        <aura-field label="with" [for]="rightId" [error]="leftPick() === rightPick() ? 'Pick two different versions.' : null">
          <select auraInput [id]="rightId" (change)="pick('right', $event)">
            @for (row of rows(); track row.revision) { <option [value]="row.revision" [selected]="row.revision === rightPick()">{{ optionLabel(row) }}</option> }
          </select>
        </aura-field>
      </div>
      @switch (compare().status) {
        @case ('loading') {
          <div class="diff" aria-busy="true">
            @for (column of [0, 1]; track column) {
              <div class="colx skeletons"><aura-skeleton width="40%" height="14px" /><aura-skeleton width="90%" /><aura-skeleton width="75%" /></div>
            }
            <span class="sr-only" role="status">Loading both versions</span>
          </div>
        }
        @case ('error') {
          <aura-status-message tone="danger" title="This version couldn't be loaded">
            <p class="banner-text">The item itself is fine. Try again.</p>
            <div class="inline-actions"><button auraButton type="button" size="sm" (click)="loadComparison()">Try again</button></div>
          </aura-status-message>
        }
        @case ('ready') {
          @if (comparison(); as cmp) {
            <div class="diff">
              <section class="colx" tabindex="0" [attr.aria-labelledby]="leftId + '-h'">
                <h3 class="colx-title" [id]="leftId + '-h'">Version {{ cmp.left }} @if (cmp.left === detail.currentRevision) { <aura-pill tone="accent" [dot]="false">Current</aura-pill> }</h3>
                <p class="diff-text">@for (seg of cmp.diff.before; track $index) {@if (seg.kind === 'removed') {<del><span class="sr-only">[Removed: </span>{{ seg.text }}<span class="sr-only">]</span></del>} @else {<span>{{ seg.text }}</span>}}</p>
              </section>
              <section class="colx" tabindex="0" [attr.aria-labelledby]="rightId + '-h'">
                <h3 class="colx-title" [id]="rightId + '-h'">Version {{ cmp.right }} @if (cmp.right === detail.currentRevision) { <aura-pill tone="accent" [dot]="false">Current</aura-pill> }</h3>
                <p class="diff-text">@for (seg of cmp.diff.after; track $index) {@if (seg.kind === 'added') {<ins><span class="sr-only">[Added: </span>{{ seg.text }}<span class="sr-only">]</span></ins>} @else {<span>{{ seg.text }}</span>}}</p>
              </section>
            </div>
            <p class="fine legend" data-compare-legend>
              @if (cmp.diff.changed) {
                <ins>Underlined green</ins> was added, <del>struck-through red</del> was removed, going from Version {{ cmp.left }} to Version {{ cmp.right }}.
              } @else {
                The two versions are the same.
              }
              @if (cmp.partial) { Comparing the first part only: one version is too long to show in full. }
            </p>
          }
        }
      }
      <div dialogActions><button auraButton type="button" (click)="closeCompare()">Close</button></div>
    </aura-dialog>

    <aura-dialog [open]="restoreTarget() !== null" role="alertdialog" size="sm" [title]="'Restore version ' + (restoreTarget() ?? '') + '?'" [dismissible]="!store.saving()" (closed)="cancelRestore()">
      <p class="body">{{ restoreBody() }}</p>
      <div dialogActions>
        <button auraButton type="button" variant="secondary" #cancelButton [disabled]="store.saving()" (click)="cancelRestore()">Cancel</button>
        <button auraButton type="button" variant="primary" [disabled]="store.saving()" [busy]="store.saving()" (click)="confirmRestore()">{{ restoreLabel() }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .versions { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .fine { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .banner-text { margin: 0; }
    .list { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .row { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 4px; padding: var(--space-3) 0; }
    .row:first-child { border-top: 0; padding-top: 0; }
    .top { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .top b { font: var(--text-label); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .row-actions { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); }
    .start { align-self: flex-start; }
    .inline-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }

    .linkbtn { background: none; border: 0; border-radius: 4px; color: var(--accent-text); cursor: pointer; font: var(--text-meta); min-height: 24px; min-width: 24px; padding: 0 2px; text-decoration: underline; text-underline-offset: 2px; }
    .linkbtn:hover { color: var(--accent-hover); }
    .linkbtn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .linkbtn:disabled { color: var(--text-muted); cursor: not-allowed; }

    .pickers { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); margin-bottom: var(--space-4); }
    .pickers aura-field { flex: 1 1 14rem; }
    .diff { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .colx { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-sizing: border-box; max-height: 360px; min-width: 0; overflow: auto; padding: 14px 16px; }
    .colx:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .skeletons { display: flex; flex-direction: column; gap: var(--space-2); }
    .colx-title { align-items: center; display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); margin: 0 0 var(--space-2); }
    .diff-text { font: var(--text-body); font-size: .875rem; line-height: 1.6; margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    ins { background: var(--success-surface); border-radius: 3px; color: var(--success-text); padding: 0 2px; text-decoration: underline dotted; }
    del { background: var(--danger-surface); border-radius: 3px; color: var(--danger-text); padding: 0 2px; text-decoration: line-through; }
    .legend { margin-top: var(--space-3); }

    .body { font: var(--text-body); margin: 0; overflow-wrap: anywhere; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (pointer: coarse) { .linkbtn { min-height: 44px; } }
    @media (max-width: 760px) { .diff { grid-template-columns: minmax(0, 1fr); } .colx { max-height: 260px; } .linkbtn { min-height: 44px; } }
  `],
})
export class MadeVersionsComponent {
  readonly store = inject(ArtifactsStore);
  private readonly toast = inject(AuraToastService);
  private readonly item = signal<ActiveGeneratedArtifactDetail | null>(null);
  private readonly uid = `made-versions-${nextVersionsId++}`;
  readonly leftId = `${this.uid}-left`;
  readonly rightId = `${this.uid}-right`;
  readonly problemText = RESTORE_PROBLEM_TEXT;

  @Input({ required: true })
  set detail(value: ActiveGeneratedArtifactDetail) {
    if (this.item()?.id !== value.id) {
      this.limit.set(VERSIONS_PAGE);
      this.closeCompare();
      this.restoreTarget.set(null);
      this.problem.set(null);
    }
    this.item.set(value);
  }
  get detail(): ActiveGeneratedArtifactDetail { return this.item() as ActiveGeneratedArtifactDetail; }

  @ViewChild('cancelButton', { read: ElementRef }) private cancelButton?: ElementRef<HTMLButtonElement>;

  readonly limit = signal(VERSIONS_PAGE);
  readonly compareOpen = signal(false);
  readonly leftPick = signal(0);
  readonly rightPick = signal(0);
  readonly compare = signal<CompareState>({ status: 'idle' });
  readonly restoreTarget = signal<number | null>(null);
  readonly problem = signal<RestoreProblem | null>(null);
  private compareRun = 0;

  readonly rows = computed(() => { const item = this.item(); return item ? versionRows(item, this.store.revisions()) : []; });
  readonly shown = computed(() => this.rows().slice(0, this.limit()));
  readonly hidden = computed(() => Math.max(0, this.rows().length - this.limit()));
  /** Restoring writes a new version, so it needs the same write access as Delete, and readable content. */
  readonly canRestore = computed(() => { const caps = this.item()?.capabilities; return !!caps?.canDelete && !!caps.canPreview; });
  readonly comparison = computed(() => { const state = this.compare(); return state.status === 'ready' ? state.comparison : null; });

  readonly restoreBody = computed(() => {
    const target = this.restoreTarget();
    const item = this.item();
    if (target === null || !item) return '';
    return `Aura saves a copy of version ${target} as a new version ${item.currentRevision + 1}. Nothing is lost: every version stays in this list.`;
  });

  problemTitle(issue: RestoreProblem): string { return `Version ${issue.revision} wasn't restored`; }

  metaLine(row: VersionListRow): string { return [row.when, row.origin, row.size].filter(Boolean).join(' · '); }

  optionLabel(row: VersionListRow): string { return `Version ${row.revision}${row.when ? ` · ${row.when}` : ''}${row.current ? ' (current)' : ''}`; }

  view(revision: number): void { void this.store.openReader(revision); }

  openCompare(): void {
    const rows = this.rows();
    if (rows.length < 2) return;
    const current = rows.find((row) => row.current) ?? rows[0];
    const previous = rows.find((row) => row.revision < current.revision) ?? rows.find((row) => row !== current);
    this.leftPick.set(previous?.revision ?? current.revision);
    this.rightPick.set(current.revision);
    this.compareOpen.set(true);
    void this.loadComparison();
  }

  closeCompare(): void {
    this.compareRun++;
    this.store.cancelComparisons();
    this.compareOpen.set(false);
    this.compare.set({ status: 'idle' });
  }

  pick(side: 'left' | 'right', event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    (side === 'left' ? this.leftPick : this.rightPick).set(value);
    void this.loadComparison();
  }

  async loadComparison(): Promise<void> {
    const left = this.leftPick();
    const right = this.rightPick();
    const run = ++this.compareRun;
    this.store.cancelComparisons();
    if (!left || !right || left === right) { this.compare.set({ status: 'idle' }); return; }
    this.compare.set({ status: 'loading' });
    const [before, after] = await Promise.all([this.store.revisionPreview(left), this.store.revisionPreview(right)]);
    if (run !== this.compareRun) return;
    if (!before || !after) { this.compare.set({ status: 'error' }); return; }
    this.compare.set({ status: 'ready', comparison: { left, right, diff: diffSides(before.text, after.text), partial: before.truncated || after.truncated } });
  }

  askRestore(revision: number): void {
    if (this.store.saving() || revision === this.detail.currentRevision) return;
    this.problem.set(null);
    this.restoreTarget.set(revision);
    // "Cancel" takes initial focus (the safe choice), like the delete confirmation.
    setTimeout(() => this.cancelButton?.nativeElement.focus(), 0);
  }

  cancelRestore(): void { if (!this.store.saving()) this.restoreTarget.set(null); }

  restoreLabel(): string { return this.store.saving() ? 'Restoring…' : `Restore version ${this.restoreTarget() ?? ''}`; }

  async confirmRestore(): Promise<void> {
    const target = this.restoreTarget();
    if (target === null || this.store.saving()) return;
    await this.runRestore(target);
  }

  /** "Try again" on the problem banner: the person already confirmed, so it restores directly. */
  async retryRestore(): Promise<void> {
    const issue = this.problem();
    if (!issue || issue.kind === 'conflict' || this.store.saving()) return;
    await this.runRestore(issue.revision);
  }

  private async runRestore(revision: number): Promise<void> {
    const outcome = await this.store.restore(revision);
    if (outcome.status === 'busy') return;
    this.restoreTarget.set(null);
    if (outcome.status === 'restored') {
      this.problem.set(null);
      this.toast.show({ message: `Restored version ${revision}. It's now version ${outcome.revision}.`, tone: 'success' });
    } else if (this.store.signedOut() || this.store.noAccess()) {
      this.problem.set(null);
    } else {
      this.problem.set({ revision, kind: outcome.status });
    }
  }
}
