import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, PillComponent, SkeletonComponent } from '@aura/shared/ui';
import { ObsBarChartComponent } from '../../ui/charts/obs-bar-chart.component';
import type { CostView, UsageView } from './health-view-model';

/** "Usage, last 7 days" (OBS-H-17) with the Cost box (OBS-H-18). */
@Component({
  selector: 'obs-health-usage',
  standalone: true,
  imports: [RouterLink, ButtonComponent, PillComponent, SkeletonComponent, ObsBarChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="usage" aria-labelledby="health-usage">
      <div class="head">
        <h2 id="health-usage">Usage, last 7 days</h2>
        <a class="link" routerLink="/more/charts">Open activity charts</a>
      </div>
      @if (asOf) {
        <p class="meta">{{ asOf }}. Usage refreshes when fresh numbers are back.</p>
      }

      @if (usage.empty) {
        <p class="empty">No usage yet in the last 7 days.</p>
      } @else {
        <div class="grid">
          <div class="words">
            <div class="row">
              <p class="label" title="Counted from output tokens, about 0.75 words each">Text written by Aura</p>
              <p class="num total"><b>{{ usage.totalWords }}</b></p>
            </div>
            <p class="meta">
              @if (usage.busiest) { {{ usage.busiest }} }
              Word counts are estimates.
            </p>

            @if (daysLoading) {
              <aura-skeleton variant="block" height="140px" />
            } @else if (usage.days.length) {
              <obs-bar-chart
                [data]="usage.days"
                label="Words written per day"
                table="toggle"
                categoryHeader="Day"
                valueHeader="Words"
              />
            }
            @if (daysFailed) {
              <p class="inline-error" role="status">
                Couldn't refresh usage by day.
                @if (usage.days.length && daysUpdatedAt) { Showing the numbers from {{ daysUpdatedAt }}. }
                <button auraButton type="button" size="sm" variant="ghost" icon="refresh" (click)="retry.emit()">Try again</button>
              </p>
            }
          </div>

          <div class="side">
            <div>
              <h3 class="label">By model</h3>
              <ul class="models">
                @for (model of usage.models; track model.model) {
                  <li>
                    <div class="row">
                      <span class="mono model">{{ model.model }}</span>
                      <span class="num share">{{ model.shareText }}</span>
                    </div>
                    <span class="meter" aria-hidden="true"><span [style.width.%]="model.share * 100"></span></span>
                    <span class="meta">
                      {{ model.words }}@if (model.costText) {<span> · {{ model.costText }}</span>}
                    </span>
                  </li>
                }
              </ul>
            </div>

            <div class="cost" [class.gap]="!cost.tracked">
              <div class="row">
                <h3 class="label">Cost</h3>
                @if (cost.tracked) {
                  <span class="num cost-value">{{ cost.value }}</span>
                } @else {
                  <aura-pill tone="neutral">{{ cost.value }}</aura-pill>
                }
              </div>
              <p class="meta">{{ cost.note }}</p>
            </div>
          </div>
        </div>
      }

      @if (usage.partial) {
        <p class="meta partial">Some usage couldn't be counted, so these numbers may be low.</p>
      }
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .usage { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: var(--space-4); padding: 24px; }
    .head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    h2 { color: var(--text); font: var(--text-card-title); font-size: 18px; margin: 0; }
    .link { color: var(--accent-text); font: var(--text-label); }
    .grid { display: grid; gap: 24px; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); }
    .words, .side { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .side { gap: 20px; }
    .row { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
    .label { color: var(--text); font: var(--text-label); margin: 0; }
    .total { margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .empty { color: var(--text-muted); margin: 0; }
    .inline-error { align-items: center; color: var(--text-muted); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-2); margin: 0; }
    .models { display: flex; flex-direction: column; gap: var(--space-3); list-style: none; margin: 10px 0 0; padding: 0; }
    .models li { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .model { font-family: var(--font-mono); font-size: 13px; overflow-wrap: anywhere; }
    .share { font: var(--text-label); }
    .meter { background: var(--accent-subtle); border-radius: 999px; display: block; height: 8px; overflow: hidden; }
    .meter span { background: var(--accent); border-radius: 999px; display: block; height: 100%; min-width: 2px; }
    .cost { border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; }
    .cost.gap { background: var(--surface-subtle); border: 1px dashed var(--control-border); }
    .cost-value { font-weight: 700; }
    .partial { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    @media (max-width: 760px) {
      .usage { padding: 20px 16px; }
      .grid { grid-template-columns: minmax(0, 1fr); }
    }
    @media (forced-colors: active) { .meter { border: 1px solid CanvasText; } .meter span { background: CanvasText; } }
  `],
})
export class ObsHealthUsageComponent {
  @Input({ required: true }) usage!: UsageView;
  @Input({ required: true }) cost!: CostView;
  @Input() asOf: string | null = null;
  @Input() daysLoading = false;
  @Input() daysFailed = false;
  /** Clock time of the last good usage-by-day load, for "Showing the numbers from …". */
  @Input() daysUpdatedAt: string | null = null;
  @Output() readonly retry = new EventEmitter<void>();
}
