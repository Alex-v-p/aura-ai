import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { PageComponent } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { ObsAlertsHeaderComponent } from './alerts-header.component';
import { useAlertsPageLive } from './alerts-live';
import { ObsAlertsStatusComponent } from './alerts-status.component';
import { noteSubjectLabels, noteSubjectOptions } from './alerts-view-models';
import { ObsNoteFormComponent } from './note-form.component';
import { ObsNotesListComponent } from './notes-list.component';

/** Notes (annotations, OBS-M-18, `/more/alerts/notes`): add a note about a run, release, experiment, quality drop or incident. */
@Component({
  selector: 'obs-notes-page',
  standalone: true,
  imports: [PageComponent, ObsAlertsHeaderComponent, ObsAlertsStatusComponent, ObsNoteFormComponent, ObsNotesListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-alerts-header section="notes" />
      <obs-alerts-status errorTitle="We couldn't load notes" />
      @if (live.pageState() !== 'error' && live.pageState() !== 'signed-out') {
        <div class="notes-layout">
          <obs-note-form [subjects]="subjects()" />
          <obs-notes-list [labels]="labels()" />
        </div>
      }
    </aura-page>
  `,
  styles: [`
    .notes-layout { align-items: start; display: grid; gap: var(--space-8); grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); }
    @media (max-width: 900px) { .notes-layout { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsNotesPageComponent {
  readonly live = useAlertsPageLive();
  private readonly observatory = inject(ObservatoryStore, { optional: true });

  readonly subjects = computed(() => {
    const snapshot = this.observatory?.snapshot();
    return noteSubjectOptions(snapshot?.runs?.items ?? [], snapshot?.deployments?.items ?? [], this.live.store.data().incidents?.items ?? []);
  });
  readonly labels = computed(() => noteSubjectLabels(this.subjects()));
}
