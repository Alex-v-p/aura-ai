import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { CitationsPanelComponent, type CitationSource } from '@aura/aura/interaction/conversations';
import { ButtonComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { researchCitationKey, researchCitationSources } from './research-citations';
import { ResearchExtendPanelComponent } from './research-extend-panel.component';
import { ResearchOutcomeComponent } from './research-outcome.component';
import { RESEARCH_DRAWER_STYLES, ResearchAdvancedComponent, ResearchSourcesComponent, researchSourceItems, type ResearchAdvancedRow } from './research-sources.component';
import { ResearchStore } from './research-store';
import {
  RESEARCH_STEPS, depthLabel, failureReasonLabel, formatDayTime, formatMinutesUsed, plural, researchStatus, stepIndex,
} from './research-view';

/** A key finding with its numbered source markers; each opens the citations panel at `key`. */
interface FindingView { readonly text: string; readonly refs: ReadonlyArray<{ readonly number: number; readonly key: string }> }

/**
 * RES-07/08 finished report and RES-10/11 partly done, didn't finish and stopped: the outcome
 * panel, Keep going once, summary, key findings, sources, the saved report and Advanced.
 * The `[n]` markers and the source titles open the citations panel with the supporting passage.
 */
@Component({
  selector: 'aura-research-report',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent, ResearchOutcomeComponent, ResearchExtendPanelComponent, ResearchSourcesComponent, ResearchAdvancedComponent, CitationsPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let d = value();
    @if (d) {
      <div class="stack report">
        @if (finished() && !store.dismissedBanners().has(d.id)) {
          <aura-status-message tone="success" title="Research finished" dismissible (dismissed)="store.dismissBanner(d.id)">
            {{ bannerCounts() }}@if (report()?.available) { {{ ' ' }}<a class="banner-link" [routerLink]="['/artifacts', report()!.artifactId]">Saved to Made by Aura</a>. }
          </aura-status-message>
        }
        <div class="head">
          <aura-pill [tone]="status().tone">{{ status().label }}</aura-pill>
          <h3 class="question" tabindex="-1">{{ d.question }}</h3>
          <p class="meta">{{ meta() }}</p>
        </div>
        @if (!finished()) {
          <aura-research-outcome [detail]="d" (keepGoing)="keepGoingOpenChange.emit(true)" />
        }
        @if (keepGoingOpen && canKeepGoing()) {
          <aura-research-extend-panel [detail]="d" [maximum]="maximum" (closed)="keepGoingOpenChange.emit(false)" />
        }
        @if (store.reportLoading() && !report()?.parsed) {
          <div class="section" aria-busy="true"><span class="sr-only">Loading the report</span><aura-skeleton variant="text" [count]="3" /></div>
        } @else {
          @if (summary().length) {
            <section class="section" [attr.aria-labelledby]="ids + '-sum'">
              <h3 class="dlabel" [id]="ids + '-sum'">{{ finished() ? 'Summary' : 'What Aura found so far' }}</h3>
              @for (paragraph of summary(); track $index) { <p class="body-text">{{ paragraph }}</p> }
            </section>
          }
          @if (finished() && findings().length) {
            <section class="section" [attr.aria-labelledby]="ids + '-kf'">
              <h3 class="dlabel" [id]="ids + '-kf'">Key findings</h3>
              <ul class="findings">
                @for (finding of findings(); track $index) {
                  <li>{{ finding.text }}@for (ref of finding.refs; track ref.number) {
                    <button type="button" class="ref" aria-haspopup="dialog" [attr.aria-label]="'Source ' + ref.number + ', show where this came from'" (click)="openCitation(ref.key)">[{{ ref.number }}]</button>
                  }</li>
                }
              </ul>
            </section>
          }
        }
        <aura-research-sources [heading]="sourcesHeading()" [items]="sources()" [limit]="5" [opensPanel]="true" (openSource)="openCitation($event)" />
        @if (report(); as r) {
          @if (r.available) {
            <div class="saved">
              <span class="ico" aria-hidden="true"><aura-icon name="sparkles" [size]="18" /></span>
              <div class="grow">
                <p>{{ finished() ? 'Saved to Made by Aura' : 'Partial report saved to Made by Aura' }}</p>
                <a [routerLink]="['/artifacts', r.artifactId]">{{ r.title ?? 'Report' }}</a>
              </div>
            </div>
          } @else {
            <div class="saved unavailable">
              <span class="ico" aria-hidden="true"><aura-icon name="file-text" [size]="18" /></span>
              <div class="grow"><strong>Report unavailable</strong><p>It was deleted from Made by Aura.</p></div>
            </div>
          }
        }
        <aura-research-advanced [rows]="advanced()" [researchId]="d.id" [taskId]="d.taskRef.taskId" [version]="d.version" />
        @if (d.capabilities.canDelete) {
          <button auraButton type="button" variant="ghost" size="sm" class="delete-research" (click)="delete.emit()">Delete research</button>
        }
      </div>
      <aura-citations-panel [open]="panelOpen()" [sources]="citationSources()" [activeKey]="citationKey()" heading="Sources"
        (activeKeyChange)="citationKey.set($event)" (closed)="panelOpen.set(false)" />
    }
  `,
  styles: [RESEARCH_DRAWER_STYLES, `
    .findings { display: flex; flex-direction: column; font: var(--text-body); font-size: .875rem; gap: 6px; margin: 0; overflow-wrap: anywhere; padding-left: 18px; }
    /* Inline [n] markers: look like the links they replace, no button chrome. */
    .ref { appearance: none; background: none; border: 0; border-radius: 4px; color: var(--accent-text); cursor: pointer; font: inherit; font-variant-numeric: tabular-nums; line-height: inherit; margin: 0 0 0 4px; padding: 0; position: relative; text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
    .ref:hover { text-decoration-thickness: 2px; }
    .ref:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    /* 44px touch target without changing the line box. */
    @media (pointer: coarse) { .ref::after { content: ''; height: 44px; left: 50%; min-width: 44px; position: absolute; top: 50%; transform: translate(-50%, -50%); width: 100%; } }
    @media (forced-colors: active) { .ref { color: LinkText; } }
    .banner-link { color: inherit; text-decoration: underline; }
    .report .delete-research { align-self: flex-start; color: var(--danger-text); }
  `],
})
export class ResearchReportComponent implements OnChanges {
  readonly store = inject(ResearchStore);
  private static nextId = 0;

  @Input({ required: true }) detail!: ActiveResearchDetail;
  /** The server maximum for this depth (Keep going limits); null while settings load. */
  @Input() maximum: ResearchBudget | null = null;
  @Input() keepGoingOpen = false;
  @Output() readonly keepGoingOpenChange = new EventEmitter<boolean>();
  /** "Delete research" was pressed; the drawer opens the delete dialog. */
  @Output() readonly delete = new EventEmitter<void>();

  readonly ids = `research-report-${ResearchReportComponent.nextId++}`;
  readonly value = signal<ActiveResearchDetail | null>(null);
  /** The bound input; set before first render (aura-research-report requires it). */
  private current(): ActiveResearchDetail {
    const value = this.value();
    if (!value) throw new Error('aura-research-report: the required input is missing.');
    return value;
  }
  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['detail']) return;
    // Another research: its sources are different, so the panel closes.
    if (this.value()?.id !== this.detail.id) { this.panelOpen.set(false); this.citationKey.set(null); }
    this.value.set(this.detail);
  }

  /** The citations panel (open, and which source it shows). */
  readonly panelOpen = signal(false);
  readonly citationKey = signal<string | null>(null);
  readonly citationSources = computed<CitationSource[]>(() => {
    const d = this.value();
    return d ? researchCitationSources(d, this.report()?.parsed?.findings ?? []) : [];
  });

  /** A `[n]` marker or a source title was pressed: show that source in the panel. */
  openCitation(key: string): void {
    this.citationKey.set(key);
    this.panelOpen.set(true);
  }

  readonly status = computed(() => researchStatus(this.current()));
  readonly finished = computed(() => this.value()?.outcome === 'completed');
  readonly canKeepGoing = computed(() => { const d = this.value(); return !!d && d.capabilities.canExtend && !d.extensionAccepted; });
  /** The linked report, only when it belongs to this research. */
  readonly report = computed(() => { const r = this.store.report(); const d = this.value(); return r && d?.artifactRefs.some((ref) => ref.artifactId === r.artifactId) ? r : null; });
  readonly summary = computed(() => this.report()?.parsed?.summary ?? []);
  readonly findings = computed<FindingView[]>(() => {
    const citations = this.value()?.citations ?? [];
    return (this.report()?.parsed?.findings ?? []).map((finding) => ({
      text: finding.text,
      refs: finding.sourceIds.flatMap((id) => {
        const index = citations.findIndex((citation) => citation.sourceId === id);
        return index < 0 ? [] : [{ number: index + 1, key: researchCitationKey(id) }];
      }),
    }));
  });
  readonly sources = computed(() => researchSourceItems(this.value()?.citations ?? []));
  readonly sourcesHeading = computed(() => {
    const count = this.value()?.citations.length ?? 0;
    const kind = this.status().kind;
    return kind === 'finished' || kind === 'partly_done' ? `Sources (${count})` : `Sources read (${count})`;
  });
  readonly bannerCounts = computed(() => {
    const d = this.current();
    const parsed = this.report()?.parsed;
    return `${plural(d.sourceCount, 'source')}${parsed ? `, ${plural(parsed.findings.length, 'key finding')}` : ''}.`;
  });
  readonly meta = computed(() => {
    const d = this.current();
    const kind = this.status().kind;
    const parts = [depthLabel(d.mode)];
    if (kind === 'finished' || kind === 'partly_done') parts.push(plural(d.sourceCount, 'source'));
    const when = formatDayTime(d.finishedAt);
    if (when) parts.push(`${kind === 'finished' ? 'finished' : 'stopped'} ${when}`);
    return parts.join(' · ');
  });
  readonly advanced = computed<ResearchAdvancedRow[]>(() => {
    const d = this.current();
    const rows: ResearchAdvancedRow[] = [];
    const reason = failureReasonLabel(d.failureClass);
    if (reason) rows.push({ label: 'Reason', value: reason });
    rows.push(
      { label: 'Sources read', value: `${d.consumedBudget.fetchedSources} of ${d.admittedBudget.fetchedSources}`, numeric: true },
      { label: 'Web searches', value: `${d.consumedBudget.searchRequests} of ${d.admittedBudget.searchRequests}`, numeric: true },
      { label: 'Time used', value: formatMinutesUsed(d.consumedBudget.wallTimeSeconds, d.admittedBudget.wallTimeSeconds), numeric: true },
      { label: 'Extra time used', value: d.extensionAccepted ? 'Yes' : 'No' },
    );
    const at = stepIndex(d.stage);
    if (!this.finished() && at < RESEARCH_STEPS.length) rows.push({ label: 'Stopped at', value: RESEARCH_STEPS[at].long });
    return rows;
  });
}
