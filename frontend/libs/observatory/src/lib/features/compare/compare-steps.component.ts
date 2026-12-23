import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { RunComparison } from '@aura/observatory-api-client';
import { AuraPreferencesService, LoadMoreComponent, TableBoxComponent } from '@aura/shared/ui';
import { barPercent, integrityWords, stepRows } from './compare-view';

const PAGE = 50;

/** "Steps side by side" (OBS-P-25 aligned trace topology): bars for A and B, 50 steps a page. */
@Component({
  selector: 'obs-compare-steps',
  standalone: true,
  imports: [RouterLink, LoadMoreComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="block" aria-labelledby="compare-steps-title">
      <h3 id="compare-steps-title">Steps side by side</h3>
      <p class="hint">Steps of both runs, matched by position in the step tree.</p>
      <aura-table-box label="Steps of both runs">
        <table class="aura-table">
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col" class="bars-col">Time <span class="key"><span class="swatch a"></span>A <span class="swatch b"></span>B</span></th>
              <th scope="col" class="r">A</th>
              <th scope="col" class="r">B</th>
              <th scope="col">Difference</th>
            </tr>
          </thead>
          <tbody>
            @for (row of visibleRows(); track row.key) {
              <tr>
                <th scope="row" class="step-name">
                  <span [attr.title]="row.rawName">{{ row.name }}</span>
                  @if (prefs.showTechnicalDetails()) { <span class="raw">{{ row.rawName }}</span> }
                </th>
                <td class="bars-col">
                  <div class="bars" aria-hidden="true">
                    <span class="bar a" [style.width.%]="percent(row.aMs)"></span>
                    <span class="bar b" [style.width.%]="percent(row.bMs)"></span>
                  </div>
                </td>
                <td class="r num">{{ row.a }}</td>
                <td class="r num">{{ row.b }}</td>
                <td>
                  <span class="num">{{ row.difference }}</span>
                  @if (row.note) { <span class="note" [class.danger]="row.tone === 'danger'"> · {{ row.note }}</span> }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="empty">No steps were recorded on either side.</td></tr>
            }
          </tbody>
        </table>
      </aura-table-box>
      @if (rows().length > visibleRows().length || rows().length > pageSize) {
        <aura-load-more [shown]="visibleRows().length" [total]="rows().length" [hasMore]="rows().length > visibleRows().length" itemLabel="steps" (loadMore)="shown.set(shown() + pageSize)" />
      }
      <p class="foot">
        Recording: A {{ integrity(result.trace.leftIntegrity) }}, B {{ integrity(result.trace.rightIntegrity) }}.
        <a [routerLink]="['/problems', result.left.runId, 'steps']">Open A</a>
        ·
        <a [routerLink]="['/problems', result.right.runId, 'steps']">Open B</a>
      </p>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .block { display: grid; gap: var(--space-3); min-width: 0; }
    h3 { font: var(--text-card-title); margin: 0; }
    .hint, .foot { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    table { min-width: 40rem; }
    .step-name { font-weight: 600; max-width: 16rem; }
    .raw { color: var(--text-muted); display: block; font: var(--text-meta); font-family: var(--font-mono); overflow-wrap: anywhere; }
    .bars-col { min-width: 10rem; width: 30%; }
    .bars { display: grid; gap: 3px; }
    .bar { border-radius: 2px; display: block; height: 8px; min-width: 0; }
    .bar.a, .swatch.a { background: var(--info); }
    .bar.b, .swatch.b { background: var(--danger); }
    .key { color: var(--text-muted); font-weight: 400; margin-left: var(--space-2); white-space: nowrap; }
    .swatch { border-radius: 2px; display: inline-block; height: 8px; margin: 0 4px 0 6px; width: 12px; }
    .note { color: var(--text-muted); }
    .note.danger { color: var(--danger-text); }
    .empty { color: var(--text-muted); }
    a { color: var(--accent-text, var(--accent)); }
  `],
})
export class ObsCompareStepsComponent {
  /** Decorator input (not `input()`): the vitest JIT renderer only binds decorator metadata. */
  @Input({ required: true }) set result(value: RunComparison) {
    if (value !== this.resultState()) this.shown.set(PAGE);
    this.resultState.set(value);
  }
  get result(): RunComparison {
    return this.resultState() as RunComparison;
  }
  private readonly resultState = signal<RunComparison | null>(null);
  readonly prefs = inject(AuraPreferencesService);
  readonly pageSize = PAGE;
  readonly shown = signal(PAGE);
  readonly rows = computed(() => stepRows(this.resultState()?.trace.alignedSpans ?? []));
  readonly visibleRows = computed(() => this.rows().slice(0, this.shown()));
  private readonly max = computed(() => Math.max(0, ...this.visibleRows().flatMap((row) => [row.aMs ?? 0, row.bMs ?? 0])));

  percent(value: number | null): number {
    return barPercent(value, this.max());
  }

  integrity(values: ReadonlyArray<string>): string {
    return integrityWords(values);
  }
}
