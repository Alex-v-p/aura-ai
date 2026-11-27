import { ChangeDetectionStrategy, Component, Input, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraPreferencesService, PillComponent, TableBoxComponent } from '@aura/shared/ui';
import type { LatestCheckRow } from './quality-view';

/** Latest checks (OBS-Q-01): one row per check set and model; the name opens its newest check run. */
@Component({
  selector: 'obs-quality-latest-checks',
  standalone: true,
  imports: [RouterLink, PillComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rows.length) {
      <aura-table-box [label]="'Latest checks, ' + rows.length + (rows.length === 1 ? ' check set' : ' check sets')" maxHeight="480px">
        <table class="aura-table">
          <thead>
            <tr>
              <th scope="col">Check set</th>
              <th scope="col">Last run</th>
              <th scope="col" class="num">Passed</th>
              <th scope="col">Result</th>
              <th scope="col" class="num">Change</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows; track row.key) {
              <tr>
                <th scope="row">
                  @if (row.latestResultId) {
                    <a [routerLink]="['/quality/runs', row.latestResultId]">{{ row.name }}</a>
                  } @else {
                    {{ row.name }}
                  }
                  @if (row.showModel || technical()) { <span class="model">{{ row.modelId }}</span> }
                </th>
                <td>{{ row.lastRun }}</td>
                <td class="num">{{ row.passed }} <span class="rate">({{ row.passRate }})</span></td>
                <td><aura-pill [tone]="row.resultTone">{{ row.result }}</aura-pill></td>
                <td class="num">{{ row.change }}</td>
              </tr>
            }
          </tbody>
        </table>
      </aura-table-box>
    } @else {
      <p class="empty">No check sets ran in this period.</p>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    th[scope='row'] { font-weight: 600; }
    th[scope='row'] a { color: var(--accent-text); }
    .model { display: block; color: var(--text-muted); font: var(--text-meta); font-weight: 400; }
    .rate { color: var(--text-muted); }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .empty { margin: 0; color: var(--text-muted); font: var(--text-meta); }
  `],
})
export class ObsQualityLatestChecksComponent {
  @Input() rows: ReadonlyArray<LatestCheckRow> = [];

  private readonly preferences = inject(AuraPreferencesService);
  readonly technical = computed(() => this.preferences.showTechnicalDetails());
}
