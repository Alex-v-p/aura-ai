import { ChangeDetectionStrategy, Component, ElementRef, Input, ViewChild, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { RunComparison } from '@aura/observatory-api-client';
import { AuraPreferencesService, PillComponent, TableBoxComponent } from '@aura/shared/ui';
import { formatClockTime, formatCount } from '../../ui/obs-format';
import { ObsCompareStepsComponent } from './compare-steps.component';
import { compareHeadline, integrityWords, partRows, partialReasonWords, summaryRows, versionRows } from './compare-view';

/** Compare result (OBS-P-25): headline, Summary, Steps side by side, Versions in use, Parts of Aura, Advanced. */
@Component({
  selector: 'obs-compare-result',
  standalone: true,
  imports: [RouterLink, PillComponent, TableBoxComponent, ObsCompareStepsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="result" [class.obsolete]="obsolete" [attr.aria-busy]="busy ? 'true' : null" aria-labelledby="compare-result-title">
      <header class="result-head">
        <p class="eyebrow">{{ obsolete ? 'Previous comparison' : 'A versus B' }} · compared at {{ comparedAt() }}</p>
        <h2 #heading id="compare-result-title" tabindex="-1">{{ headline()[0] }}</h2>
        @for (line of headline().slice(1); track $index) { <p class="lead">{{ line }}</p> }
        <p class="legend">
          <strong>A</strong> is the one to compare against · <strong>B</strong> · Difference = B minus A ·
          A missing value never counts as "Same".
        </p>
        @if (result.partialReasons.length || result.unavailableMarkerCount) {
          <p class="legend">
            @if (result.partialReasons.length) { Some data is missing because {{ reasons() }}. }
            @if (result.unavailableMarkerCount) { {{ result.unavailableMarkerCount }} version {{ result.unavailableMarkerCount === 1 ? 'value is' : 'values are' }} not available. }
          </p>
        }
        @if (result.freshness.state === 'unavailable') {
          <p class="legend">We can't tell how recent this data is.</p>
        }
      </header>

      <section class="block" aria-labelledby="compare-summary-title">
        <h3 id="compare-summary-title">Summary</h3>
        <aura-table-box label="Run summary">
          <table class="aura-table">
            <thead><tr><th scope="col">What</th><th scope="col">A</th><th scope="col">B</th><th scope="col">Difference</th></tr></thead>
            <tbody>
              @for (row of summary(); track row.label) {
                <tr>
                  <th scope="row">{{ row.label }}</th>
                  <td>{{ row.a }}</td>
                  <td>{{ row.b }}</td>
                  <td><aura-pill [tone]="row.tone">{{ row.difference }}</aura-pill></td>
                </tr>
              }
            </tbody>
          </table>
        </aura-table-box>
      </section>

      <obs-compare-steps [result]="result" />

      <section class="block" aria-labelledby="compare-versions-title">
        <h3 id="compare-versions-title">Versions in use</h3>
        <p class="hint">Versions used by each run. A version that wasn't kept never counts as the same.</p>
        <aura-table-box label="Versions used by each run">
          <table class="aura-table">
            <thead><tr><th scope="col">Version</th><th scope="col">A</th><th scope="col">B</th><th scope="col">Difference</th></tr></thead>
            <tbody>
              @for (row of versions(); track row.key) {
                <tr>
                  <th scope="row">{{ row.label }}</th>
                  <td class="value">{{ row.a }}</td>
                  <td class="value">{{ row.b }}</td>
                  <td><aura-pill [tone]="row.tone">{{ row.difference }}</aura-pill></td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="empty">No versions were kept for these runs.</td></tr>
              }
            </tbody>
          </table>
        </aura-table-box>
      </section>

      <section class="block" aria-labelledby="compare-parts-title">
        <h3 id="compare-parts-title">Parts of Aura</h3>
        <p class="hint">Measurements per part of Aura. Differences are shown only when both sides have a value.</p>
        <aura-table-box label="Measurements per part of Aura">
          <table class="aura-table">
            <thead><tr><th scope="col">Part</th><th scope="col">Matched</th><th scope="col">A</th><th scope="col">B</th><th scope="col">Difference</th></tr></thead>
            <tbody>
              @for (row of parts(); track row.key) {
                <tr>
                  <th scope="row">
                    <span [attr.title]="row.componentId">{{ row.name }}</span>
                    <span class="sub">{{ row.step }}</span>
                    @if (prefs.showTechnicalDetails()) { <span class="sub mono">{{ row.componentId }}</span> }
                  </th>
                  <td>{{ row.matched }}</td>
                  <td>{{ row.a }}</td>
                  <td>{{ row.b }}</td>
                  <td>{{ row.difference }}</td>
                </tr>
              } @empty {
                <tr><td colspan="5" class="empty">No measurements were kept for the parts of Aura in these runs.</td></tr>
              }
            </tbody>
          </table>
        </aura-table-box>
        <p class="hint">
          <a [routerLink]="['/problems', result.left.runId]">Open run A</a> ·
          <a [routerLink]="['/problems', result.right.runId]">Open run B</a>
        </p>
      </section>

      <details class="advanced">
        <summary>Advanced</summary>
        <dl>
          <div><dt>Snapshot</dt><dd>{{ snapshotUtc() }}</dd></div>
          <div><dt>Capture policy</dt><dd class="mono">{{ result.capturePolicy }}</dd></div>
          <div><dt>Rows scanned</dt><dd>{{ scanned() }}</dd></div>
          <div><dt>Run IDs</dt><dd class="mono">A {{ result.left.runId }} · B {{ result.right.runId }}</dd></div>
          <div><dt>Trace IDs</dt><dd class="mono">A {{ result.trace.leftTraceId ?? 'not kept' }} · B {{ result.trace.rightTraceId ?? 'not kept' }}</dd></div>
          <div><dt>Trace integrity</dt><dd>A {{ integrity(result.trace.leftIntegrity) }}, B {{ integrity(result.trace.rightIntegrity) }}</dd></div>
          @if (result.partialReasons.length) {
            <div><dt>Partial reasons</dt><dd class="mono">{{ result.partialReasons.join(', ') }}</dd></div>
          }
        </dl>
      </details>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .result { display: grid; gap: var(--space-8); min-width: 0; transition: opacity 150ms ease-out; }
    .result.obsolete { opacity: .62; }
    .result-head { border-bottom: 1px solid var(--border); display: grid; gap: var(--space-2); padding-bottom: var(--space-6); }
    .eyebrow { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    h2 { font: var(--text-section); margin: 0; overflow-wrap: anywhere; }
    h2:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
    h3 { font: var(--text-card-title); margin: 0; }
    .lead { margin: 0; max-width: 70ch; }
    .legend, .hint { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .block { display: grid; gap: var(--space-3); min-width: 0; }
    .value { overflow-wrap: anywhere; }
    .sub { color: var(--text-muted); display: block; font: var(--text-meta); }
    .mono { font-family: var(--font-mono); overflow-wrap: anywhere; }
    .empty { color: var(--text-muted); }
    a { color: var(--accent-text, var(--accent)); }
    .advanced summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced dl { display: grid; gap: var(--space-2); margin: var(--space-3) 0 0; }
    .advanced dl div { display: grid; gap: 2px; }
    .advanced dt { color: var(--text-muted); font: var(--text-meta); }
    .advanced dd { margin: 0; }
    @media (prefers-reduced-motion: reduce) { .result { transition: none; } }
  `],
})
export class ObsCompareResultComponent {
  /** Decorator inputs (not `input()`): the vitest JIT renderer only binds decorator metadata. */
  @Input({ required: true }) set result(value: RunComparison) { this.resultState.set(value); }
  get result(): RunComparison { return this.resultState() as RunComparison; }
  @Input() obsolete = false;
  @Input() busy = false;
  @ViewChild('heading') private heading?: ElementRef<HTMLHeadingElement>;

  readonly prefs = inject(AuraPreferencesService);
  private readonly resultState = signal<RunComparison | null>(null);
  private readonly current = computed(() => this.resultState() as RunComparison);

  readonly headline = computed(() => compareHeadline(this.current()));
  readonly summary = computed(() => summaryRows(this.current()));
  readonly versions = computed(() => versionRows(this.current()));
  readonly parts = computed(() => partRows(this.current()));
  readonly reasons = computed(() => partialReasonWords(this.current().partialReasons));
  readonly comparedAt = computed(() => formatClockTime(this.current().snapshotAt));
  readonly scanned = computed(() => formatCount(this.current().scan.scannedRows));
  readonly snapshotUtc = computed(() => {
    const date = new Date(this.current().snapshotAt);
    return Number.isNaN(date.getTime()) ? 'Unknown' : `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
  });

  integrity(values: ReadonlyArray<string>): string {
    return integrityWords(values);
  }

  focusHeading(): void {
    this.heading?.nativeElement.focus();
  }
}
