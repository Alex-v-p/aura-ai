import { ChangeDetectionStrategy, Component, ElementRef, Input, ViewChild, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  AuraInputDirective,
  AuraPreferencesService,
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FieldComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { formatCount, formatPercent } from '../../ui/obs-format';
import { ObsPartConnectionsComponent } from './part-connections.component';
import { partName } from './part-names';
import { defaultVersion, definitionWord, healthWord, partLink, trendBars, trendSentence, versionChoices } from './parts-view';

/**
 * Part detail panel (OBS-M-04, OBS-M-05): recent outcomes, description, how parts connect.
 * The page component opens the part in the store; this panel only reads the selection.
 */
@Component({
  selector: 'obs-part-detail-panel',
  standalone: true,
  imports: [
    RouterLink,
    AuraInputDirective,
    ButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldComponent,
    PillComponent,
    SkeletonComponent,
    StatusMessageComponent,
    ObsPartConnectionsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel" aria-labelledby="part-detail-title">
      <header class="head">
        <div class="title-row">
          <h2 #heading id="part-detail-title" tabindex="-1" [attr.title]="id()">{{ name() }}</h2>
          <a auraButton variant="ghost" size="sm" icon="x" class="close" routerLink="/more/parts">Close</a>
        </div>
        <div class="sub-row">
          <aura-pill [tone]="health().tone">{{ health().word }}</aura-pill>
          @if (versions().length > 1) {
            <aura-field label="Version" for="part-detail-version">
              <select auraInput id="part-detail-version" [value]="version()" (change)="changeVersion($event)">
                @for (item of versions(); track item) {
                  <option [value]="item">{{ item }}{{ item === runningVersion() ? ' (running now)' : '' }}</option>
                }
              </select>
            </aura-field>
          } @else {
            <span class="meta version">Version {{ version() }}</span>
          }
        </div>
      </header>

      @if (state() === 'loading') {
        <div class="loading" role="status">
          <p class="meta">Loading version {{ version() }}…</p>
          <aura-skeleton variant="block" height="120px" />
          <aura-skeleton variant="text" [count]="3" />
        </div>
      } @else if (state() === 'error') {
        <aura-error-state
          title="We couldn't load this part's details"
          message="The connection to the Observatory dropped. Nothing was lost."
          [headingLevel]="3"
          (retry)="retryAll()"
        />
      } @else {
        @if (missingParts().length) {
          <aura-status-message tone="warning" title="Some details are missing">
            {{ missingSentence() }}
            <button auraButton type="button" size="sm" variant="ghost" (click)="retryAll()">Try again</button>
          </aura-status-message>
        }

        @if (isEmpty()) {
          <aura-empty-state
            icon="file-text"
            [headingLevel]="3"
            [title]="'No description or connections for version ' + version()"
            [message]="emptyMessage()"
          >
            @if (runningVersion() && runningVersion() !== version()) {
              <a auraButton [routerLink]="link(runningVersion()!)">Show {{ runningVersion() }}</a>
            }
          </aura-empty-state>
        }

        <section class="block" aria-labelledby="part-outcomes-title">
          <h3 id="part-outcomes-title">Recent outcomes</h3>
          @if (healthLoading()) {
            <aura-skeleton variant="block" height="96px" />
          } @else if (healthError()) {
            <p class="meta">Not available right now.</p>
          } @else {
            <div class="figures">
              <div><span class="figure num">{{ uses() }}</span><span class="meta">uses</span></div>
              <div><span class="figure num">{{ failed() }}</span><span class="meta">failed</span></div>
              <div><span class="figure num">{{ slowEnd() }}</span><span class="meta">slow end (1 in 20)</span></div>
            </div>
            @if (bars().length) {
              <div class="trend" role="img" [attr.aria-label]="'Uses per period: ' + trendText()">
                @for (bar of bars(); track bar.key) {
                  <span class="bar" [style.height.%]="bar.percent" [class.has-failures]="bar.failed > 0"></span>
                }
              </div>
              <div class="axis meta" aria-hidden="true">
                <span>{{ bars()[0].label }}</span>
                <span>{{ bars()[bars().length - 1].label }}</span>
              </div>
              <details class="as-table">
                <summary>Show as table</summary>
                <p class="meta">{{ trendText() }}</p>
              </details>
            }
          }
        </section>

        @if (definition(); as definition) {
          <section class="block" aria-labelledby="part-description-title">
            <h3 id="part-description-title">Description</h3>
            <dl class="facts">
              <div><dt>Owner</dt><dd>{{ plain(definition.owner) }}</dd></div>
              <div><dt>Kind</dt><dd>{{ plain(definition.category) }}</dd></div>
              <div><dt>What it measures</dt><dd>{{ measures(definition.measurements) }}</dd></div>
              <div><dt>Quality checks</dt><dd>{{ definition.evaluators.length ? measures(definition.evaluators) : 'None set up' }}</dd></div>
            </dl>
          </section>
        }

        <obs-part-connections
          [topology]="topology()"
          [loading]="state() === 'loading'"
          [failed]="!topology() && missingParts().includes('connections')"
          (retry)="retryAll()"
        />

        <details class="advanced">
          <summary>Advanced</summary>
          <dl class="facts">
            <div><dt>Exact ID</dt><dd class="mono">{{ id() }}</dd></div>
            <div><dt>Version</dt><dd class="mono">{{ version() }}</dd></div>
            <div><dt>Description state</dt><dd>{{ definitionState() }}</dd></div>
            @if (definition(); as definition) {
              <div><dt>Input format</dt><dd class="mono">{{ definition.inputSchemaId }}</dd></div>
              <div><dt>Output format</dt><dd class="mono">{{ definition.outputSchemaId }}</dd></div>
              <div><dt>Measurements</dt><dd class="mono">{{ definition.measurements.join(', ') || 'None declared' }}</dd></div>
              <div><dt>Evaluators</dt><dd class="mono">{{ definition.evaluators.join(', ') || 'None declared' }}</dd></div>
              <div><dt>Owner and kind</dt><dd class="mono">{{ definition.owner }} · {{ definition.category }}</dd></div>
            }
          </dl>
        </details>
      }
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: grid; gap: var(--space-6); min-width: 0; padding: var(--space-6); }
    .head { display: grid; gap: var(--space-3); }
    .title-row { align-items: flex-start; display: flex; gap: var(--space-3); justify-content: space-between; }
    h2 { font: var(--text-section); margin: 0; min-width: 0; overflow-wrap: anywhere; }
    h2:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
    h3 { font: var(--text-card-title); margin: 0; }
    .sub-row { align-items: end; display: flex; flex-wrap: wrap; gap: var(--space-3); }
    .version { overflow-wrap: anywhere; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); overflow-wrap: anywhere; }
    .loading, .block { display: grid; gap: var(--space-3); min-width: 0; }
    .figures { display: flex; flex-wrap: wrap; gap: var(--space-6); }
    .figures div { display: grid; gap: 2px; }
    .figure { font-size: 24px; font-weight: 700; line-height: 1.2; }
    .trend { align-items: end; background: var(--surface-subtle); border-bottom: 1px solid var(--control-border); border-radius: var(--r-sm) var(--r-sm) 0 0; display: flex; gap: 4px; height: 72px; max-width: 32rem; padding: var(--space-2) var(--space-2) 0; }
    .bar { background: var(--accent); border-radius: 2px 2px 0 0; flex: 1; min-height: 0; }
    .bar.has-failures { background: var(--danger); }
    .axis { display: flex; justify-content: space-between; max-width: 32rem; }
    .as-table summary, .advanced summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .facts { display: grid; gap: var(--space-3) var(--space-6); grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); margin: var(--space-3) 0 0; }
    .facts div { display: grid; gap: 2px; min-width: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { margin: 0; overflow-wrap: anywhere; }
    @media (max-width: 760px) { .panel { border: 0; border-radius: 0; padding: 0; } }
  `],
})
export class ObsPartDetailPanelComponent {
  // Decorator inputs (not input()): the vitest JIT renderer only binds decorator metadata.
  @Input({ required: true }) set componentId(value: string) { this.id.set(value ?? ''); }
  @Input({ required: true }) set componentVersion(value: string) { this.version.set(value ?? ''); }
  @ViewChild('heading') private heading?: ElementRef<HTMLHeadingElement>;

  readonly store = inject(ObservatoryStore);
  readonly prefs = inject(AuraPreferencesService);
  private readonly router = inject(Router);
  readonly id = signal('');
  readonly version = signal('');

  readonly summary = computed(() => this.store.components().find((part) => part.componentId === this.id()) ?? null);
  readonly name = computed(() => partName(this.id()));
  readonly versions = computed(() => {
    const part = this.summary();
    const list = part ? versionChoices(part) : [];
    return list.includes(this.version()) ? list : [this.version(), ...list];
  });
  readonly runningVersion = computed(() => { const part = this.summary(); return part ? defaultVersion(part) : null; });
  readonly definitionState = computed(() => definitionWord(this.summary()?.definitionState));
  readonly selection = computed(() => {
    const selected = this.store.selectedComponent();
    return selected && selected.componentId === this.id() && selected.componentVersion === this.version() ? selected : null;
  });
  readonly state = computed(() => this.selection()?.state ?? 'loading');
  readonly definition = computed(() => this.selection()?.definition ?? null);
  readonly topology = computed(() => this.selection()?.topology ?? null);

  readonly healthEntry = computed(() => this.store.componentHealthById()[this.id()] ?? null);
  readonly healthLoading = computed(() => this.store.isComponentHealthLoading(this.id()));
  readonly healthError = computed(() => this.store.componentHealthErrors()[this.id()] ?? null);
  readonly healthSummary = computed(() => this.healthEntry()?.summary ?? this.summary()?.health ?? null);
  readonly health = computed(() => healthWord(this.healthSummary()));
  readonly uses = computed(() => formatCount(this.healthSummary()?.sampleCount ?? null));
  readonly failed = computed(() => formatPercent(this.healthSummary()?.errorRate ?? null));
  readonly slowEnd = computed(() => { const p95 = this.healthSummary()?.latencyP95Ms ?? null; return p95 === null ? '—' : formatDurationMs(p95); });
  readonly bars = computed(() => trendBars(this.healthEntry()?.points ?? []));
  readonly trendText = computed(() => trendSentence(this.bars()));

  /** Which parts failed to load: from the store's partial message and the health request. */
  readonly missingParts = computed<ReadonlyArray<'description' | 'connections' | 'outcomes'>>(() => {
    const selection = this.selection();
    const missing: Array<'description' | 'connections' | 'outcomes'> = [];
    const error = selection?.state === 'partial' ? selection.error ?? '' : '';
    if (error.startsWith('Some component details')) {
      if (error.includes('definition') && this.summary()?.definitionState === 'declared') missing.push('description');
      if (error.includes('dependencies')) missing.push('connections');
    }
    if (this.healthError()) missing.push('outcomes');
    return missing;
  });
  readonly missingSentence = computed(() => {
    const labels: Record<string, string> = { description: 'The description', connections: 'How parts connect', outcomes: 'Recent outcomes' };
    const missing = this.missingParts().map((key) => labels[key]);
    return `${missing.join(' and ')} couldn't be loaded. The rest below is current.`;
  });
  readonly emptyMessage = computed(() => {
    const running = this.runningVersion();
    return running && running !== this.version() ? "Pick the version that's running now to see more." : 'This version was seen in use, but nothing else is on file.';
  });
  readonly isEmpty = computed(() => {
    const state = this.state();
    return (state === 'ready' || state === 'partial') && !this.definition() && !this.topology() && !this.missingParts().some((key) => key !== 'outcomes');
  });

  link(version: string): ReadonlyArray<string> {
    return partLink(this.id(), version);
  }

  plain(value: string): string {
    const text = value.replaceAll('_', ' ').replaceAll('.', ' ').trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  measures(values: ReadonlyArray<string>): string {
    if (!values.length) return 'Nothing declared';
    return values.map((value) => value.replace(/_(ms|count)$/, '').replaceAll('_', ' ').replaceAll('.', ' ')).join(', ').replace(/^./, (c) => c.toUpperCase());
  }

  changeVersion(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value && value !== this.version()) void this.router.navigate(partLink(this.id(), value));
  }

  retryAll(): void {
    void this.store.openComponent(this.id(), this.version());
    if (!this.healthEntry() && !this.healthLoading()) void this.store.componentHealth(this.id());
  }

  focusHeading(): void {
    this.heading?.nativeElement.focus();
  }
}
