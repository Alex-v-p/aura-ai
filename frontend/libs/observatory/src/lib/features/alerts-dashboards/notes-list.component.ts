import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { AuraPreferencesService, AuraToastService, ButtonComponent, EmptyStateComponent, SkeletonComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import { ObsAlertsConfirmDialogComponent } from './alerts-confirm-dialog.component';
import { noteExcerpt, noteRows, type NoteRow, type NoteSubjectLabels } from './alerts-view-models';

const NOTES_PAGE_SIZE = 10;

/** "Recent notes" (OBS-M-18): newest first, 10 at a time, long notes clamp with "Show all", Delete asks first. */
@Component({
  selector: 'obs-notes-list',
  standalone: true,
  imports: [ButtonComponent, EmptyStateComponent, SkeletonComponent, ObsAlertsConfirmDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="notes" aria-labelledby="recent-notes-title">
      <div class="head">
        <h2 id="recent-notes-title" tabindex="-1">Recent notes</h2>
        @if (loaded() && rows().length) { <span class="meta">{{ rows().length }} {{ rows().length === 1 ? 'note' : 'notes' }}</span> }
      </div>
      @if (!loaded() && store.state() === 'loading') {
        <div aria-busy="true">
          <span class="sr-only">Loading notes</span>
          <aura-skeleton variant="text" [count]="3" />
        </div>
      } @else if (!loaded()) {
        <p class="meta">We couldn't load your notes. Use Refresh to try again.</p>
      } @else if (!rows().length) {
        <aura-empty-state icon="file-text" title="No notes yet" message="Notes you add show up here." [headingLevel]="3" />
      } @else {
        <ul class="list" role="list">
          @for (row of shownRows(); track row.id) {
            <li class="note">
              <p class="text" [class.clamped]="row.long && !expanded().has(row.id)" [id]="'note-text-' + row.id">{{ row.text }}</p>
              @if (row.long) {
                <button auraButton type="button" variant="ghost" size="sm" class="toggle"
                  [attr.aria-expanded]="expanded().has(row.id)" [attr.aria-controls]="'note-text-' + row.id" (click)="toggle(row.id)">
                  {{ expanded().has(row.id) ? 'Show less' : 'Show all' }}
                </button>
              }
              <div class="foot">
                <span class="meta">{{ row.meta }}</span>
                <button auraButton type="button" variant="ghost" size="sm" icon="trash"
                  [disabled]="!!store.busyAction()" (click)="ask(row)">
                  Delete<span class="sr-only"> this note</span>
                </button>
              </div>
              @if (showIds()) { <code class="raw">{{ row.rawTarget }} · note {{ row.id }}</code> }
            </li>
          }
        </ul>
        @if (rows().length > shown()) {
          <button auraButton type="button" size="sm" class="more" (click)="shown.set(shown() + pageSize)">
            Show {{ moreCount() }} more
          </button>
        }
      }
      <p class="privacy">Note text is never sent with live updates or put in links.</p>
    </section>

    <obs-alerts-confirm-dialog
      [open]="!!pending()"
      title="Delete this note?"
      confirmLabel="Delete note"
      busyLabel="Deleting…"
      tone="danger"
      errorTitle="Couldn't delete the note"
      [busy]="busy()"
      [error]="error()"
      (confirmed)="confirm()"
      (cancelled)="cancel()"
    >
      <p class="excerpt">“{{ excerpt() }}”</p>
      <p>The note is deleted for good. A record that a note was deleted is kept, without its text.</p>
    </obs-alerts-confirm-dialog>
  `,
  styles: [`
    .notes { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    h2 { font: var(--text-section); margin: 0; }
    h2:focus { outline: none; }
    .meta, .privacy { color: var(--text-muted); font: var(--text-meta); }
    .privacy { border-top: 1px solid var(--border); margin: var(--space-2) 0 0; padding-top: var(--space-3); }
    .list { display: flex; flex-direction: column; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
    .note { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); }
    .text { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    .text.clamped { -webkit-box-orient: vertical; -webkit-line-clamp: 3; display: -webkit-box; overflow: hidden; }
    .toggle { align-self: flex-start; }
    .foot { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
    .raw { color: var(--text-muted); font-family: var(--font-mono); font-size: .75rem; overflow-wrap: anywhere; }
    .more { align-self: flex-start; }
    .excerpt { font-style: italic; overflow-wrap: anywhere; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `],
})
export class ObsNotesListComponent {
  readonly store = inject(OperationsWorkspaceStore);
  private readonly toast = inject(AuraToastService);
  private readonly preferences = inject(AuraPreferencesService);
  // Decorator input (not input()): the vitest JIT setup only sees decorator metadata.
  readonly labelsState = signal<NoteSubjectLabels>(new Map());
  @Input() set labels(value: NoteSubjectLabels) { this.labelsState.set(value); }
  readonly pageSize = NOTES_PAGE_SIZE;
  readonly moreCount = computed(() => Math.min(NOTES_PAGE_SIZE, this.rows().length - this.shown()));

  readonly shown = signal(NOTES_PAGE_SIZE);
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  readonly loaded = computed(() => this.store.data().annotations !== null);
  readonly rows = computed(() => noteRows(this.store.data().annotations?.items ?? [], this.labelsState()));
  readonly shownRows = computed(() => this.rows().slice(0, this.shown()));
  readonly showIds = computed(() => this.preferences.showTechnicalDetails());

  readonly pending = signal<NoteRow | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly excerpt = computed(() => noteExcerpt(this.pending()?.text ?? ''));

  toggle(id: string): void {
    this.expanded.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  ask(row: NoteRow): void {
    this.error.set(null);
    this.pending.set(row);
  }

  cancel(): void {
    if (this.busy()) return;
    this.pending.set(null);
    this.error.set(null);
  }

  async confirm(): Promise<void> {
    const row = this.pending();
    if (!row || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.store.deleteAnnotation(row.annotation);
      this.pending.set(null);
      this.toast.show({ message: 'Note deleted.', tone: 'success' });
      // The deleted note's button is gone; the dialog returns focus to it, so move focus to the list.
      setTimeout(() => document.getElementById('recent-notes-title')?.focus());
    } catch {
      this.error.set('The note is still there. Try again in a moment.');
    } finally {
      this.busy.set(false);
    }
  }
}
