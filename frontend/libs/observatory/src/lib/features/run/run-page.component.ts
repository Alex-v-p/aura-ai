import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import {
  ButtonComponent,
  ErrorStateComponent,
  IconComponent,
  PageComponent,
  PageHeaderComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
  type AuraTab,
} from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { formatClockTime } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsRunContext } from './run-context';
import { compareLink, runSubtitle } from './run-page.utils';
import { runHeadline, runStatusTone, runStatusWord } from './run-wording';

/**
 * Run page (OBS-P-12..26), parent route /problems/:runId. Loads the run into ObservatoryStore,
 * renders the header (back link, status, Compare with a good run, route tabs) and the run-level
 * notices, and hosts the tabs What happened · Steps · Details in its router outlet.
 */
@Component({
  selector: 'obs-run-page',
  standalone: true,
  imports: [
    RouterLink,
    RouterOutlet,
    ButtonComponent,
    ErrorStateComponent,
    IconComponent,
    PageComponent,
    PageHeaderComponent,
    PillComponent,
    SkeletonComponent,
    StatusMessageComponent,
  ],
  providers: [ObsRunContext],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      @if (!ctx.notFound()) {
        <a class="back" routerLink="/problems">
          <aura-icon name="chevron-left" [size]="16" />
          <span>Problems</span>
          <span class="sr-only">: back to the list</span>
        </a>
      }

      @if (ctx.notFound()) {
        <section class="not-found" aria-labelledby="run-not-found-title">
          <aura-icon name="search" [size]="28" />
          <h1 id="run-not-found-title" tabindex="-1">We can't find this run</h1>
          <p>The link may be wrong or incomplete. Runs are listed in Problems and in All runs.</p>
          <!-- The API can't tell an unknown run from one that is no longer kept, so both cases share this page. -->
          <p>
            It may also be no longer kept: old runs are removed by
            <a class="inline-link" routerLink="/more/storage">Storage and cleanup</a>.
          </p>
          <div class="actions">
            <a auraButton variant="primary" routerLink="/problems/all">Browse runs</a>
            <a auraButton routerLink="/problems">Back to Problems</a>
          </div>
          <details class="tech">
            <summary>Technical details</summary>
            <p>Requested address: <code>{{ requestedAddress() }}</code></p>
          </details>
        </section>
      } @else {
        <aura-page-header
          eyebrow="Problems"
          [title]="headline()"
          [description]="subtitle()"
          [tabs]="tabs()"
          tabsLabel="Run sections"
          headingId="run-page-title"
        >
          @if (detail(); as run) {
            <aura-pill [tone]="statusTone()">{{ statusWord() }}</aura-pill>
            @if (showCompare()) {
              <a
                auraButton
                icon="list-checks"
                [routerLink]="compare().path"
                [queryParams]="compare().queryParams"
                [attr.title]="compare().hint"
              >{{ compare().label }}</a>
            }
          }
        </aura-page-header>

        <p class="sr-only" role="status" aria-live="polite">{{ announcement() }}</p>

        @if (store.liveDisconnected() && detail()) {
          <aura-status-message tone="warning" title="Live updates are off. Trying to reconnect…">
            {{ lastVersionNote('The story below is the last version') }}
          </aura-status-message>
        }

        @if (detail()) {
          @if (store.selectedRunState() === 'loading') {
            <p class="refreshing" role="status">
              <aura-icon name="loader" [size]="16" />
              Refreshing this run. You're seeing the last version.
            </p>
          } @else if (store.selectedRunState() === 'error') {
            <aura-status-message tone="warning" [title]="staleTitle()">
              <button auraButton size="sm" type="button" (click)="ctx.retry()">Try again</button>
            </aura-status-message>
          }
          <div class="panel" id="run-tab-panel">
            <router-outlet />
          </div>
        } @else if (store.selectedRunState() === 'error') {
          <aura-error-state
            title="Couldn't load this run"
            [message]="loadErrorMessage()"
            [headingLevel]="2"
            (retry)="ctx.retry()"
          />
        } @else {
          <div class="loading" role="status" aria-busy="true">
            <span class="sr-only">Loading this run</span>
            @if (store.liveDisconnected()) {
              <p class="refreshing">Live updates are off. Trying to reconnect…</p>
            }
            <aura-skeleton variant="text" [count]="3" />
            <aura-skeleton variant="card" />
          </div>
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .back {
      align-items: center; align-self: flex-start; border-radius: var(--r-sm); color: var(--accent-text);
      display: inline-flex; font: var(--text-label); gap: var(--space-1); min-height: 32px; padding: 0 var(--space-1);
      margin-left: calc(-1 * var(--space-1)); text-decoration: none;
    }
    .back:hover { text-decoration: underline; }
    .refreshing { align-items: center; color: var(--text-muted); display: flex; font: var(--text-meta); gap: var(--space-2); margin: 0; }
    .compare-note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .panel { min-width: 0; }
    .loading { display: grid; gap: var(--space-4); }
    .not-found {
      align-items: center; display: flex; flex-direction: column; gap: var(--space-3); margin: var(--space-12) auto;
      max-width: 32rem; text-align: center; color: var(--text-muted);
    }
    .not-found h1 { color: var(--text); font: var(--text-page-title); margin: 0; }
    .not-found p { margin: 0; }
    .inline-link { color: var(--accent-text); }
    .not-found .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: center; margin-top: var(--space-2); }
    .tech { font: var(--text-meta); margin-top: var(--space-4); text-align: left; }
    .tech summary { cursor: pointer; min-height: 24px; }
    .tech code { font-family: var(--font-mono); overflow-wrap: anywhere; }
    @media (max-width: 760px) {
      .back { min-height: 44px; }
      .not-found { margin: var(--space-8) auto; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .refreshing aura-icon { animation: obs-run-spin 1s linear infinite; }
      @keyframes obs-run-spin { to { transform: rotate(360deg); } }
    }
  `],
})
export class ObsRunPageComponent {
  /** Route param (withComponentInputBinding). A decorator input: the vitest JIT setup only sees decorator metadata. */
  readonly runIdValue = signal<string | null>(null);
  @Input() set runId(value: string | null | undefined) { this.runIdValue.set(value ?? null); }

  protected readonly store = inject(ObservatoryStore);
  protected readonly ctx = inject(ObsRunContext);
  private readonly refresh = inject(ObsRefreshService);
  private readonly router = inject(Router);
  private lastRevision = this.refresh.revision();

  protected readonly detail = this.ctx.detail;
  protected readonly headline = computed(() => {
    const run = this.detail();
    return run ? runHeadline(run, this.ctx.failure()) : 'Run';
  });
  protected readonly subtitle = computed(() => {
    const run = this.detail();
    return run ? runSubtitle(run) : '';
  });
  /** Announces the opened run's status once it loads (the old inspector's live status line). */
  protected readonly announcement = computed(() => {
    const run = this.detail();
    return run ? `${this.headline()}. Status: ${runStatusWord(run.status)}. ${this.subtitle()}.` : '';
  });
  protected readonly statusWord = computed(() => runStatusWord(this.detail()?.status ?? 'unknown'));
  protected readonly statusTone = computed(() => runStatusTone(this.detail()?.status ?? 'unknown'));
  protected readonly tabs = computed<ReadonlyArray<AuraTab>>(() => {
    const id = this.runIdValue();
    if (!id) return [];
    const base = `/problems/${encodeURIComponent(id)}`;
    return [
      { id: 'summary', label: 'What happened', route: base, exact: true },
      { id: 'steps', label: 'Steps', route: `${base}/steps` },
      { id: 'details', label: 'Details', route: `${base}/details` },
    ];
  });
  /** A run that worked needs no comparison; "Compare two runs" in More covers that (W2ObsPStatesRun). */
  protected readonly showCompare = computed(() => {
    const status = this.detail()?.status;
    return Boolean(status && status !== 'succeeded' && status !== 'running' && status !== 'queued');
  });
  protected readonly compare = computed(() => compareLink(this.runIdValue() ?? '', this.ctx.goodRun()));
  protected readonly requestedAddress = computed(() => {
    this.runIdValue();
    return this.router.url;
  });
  protected readonly loadErrorMessage = computed(() => {
    const error = this.store.selectedRunError();
    if (error && /did not respond/.test(error)) return "The Observatory didn't answer in time. Nothing was lost.";
    return "The Observatory couldn't load this run right now. Nothing was lost.";
  });

  constructor() {
    effect(() => {
      const runId = this.runIdValue();
      untracked(() => {
        this.ctx.setRunId(runId);
        if (!runId) return;
        void this.store.openRun(runId).finally(() => this.refresh.settled());
        this.store.activateSelectedRunView();
        void this.ctx.loadLog();
      });
    });
    // The store retries a missing run and later rewrites its error; remember a 404 for this run.
    effect(() => {
      const runId = this.store.selectedRunId();
      const error = this.store.selectedRunError();
      untracked(() => this.ctx.noteStoreError(runId, error));
    });
    effect(() => {
      if (this.store.selectedRunState() === 'ready' && this.ctx.detail()) untracked(() => this.ctx.markLoaded());
    });
    // Header Refresh reloads this run and its log in place.
    effect(() => {
      const revision = this.refresh.revision();
      if (revision === this.lastRevision) return;
      this.lastRevision = revision;
      untracked(() => {
        const runId = this.runIdValue();
        if (!runId) { this.refresh.settled(); return; }
        void Promise.allSettled([this.store.openRun(runId), this.ctx.loadLog()]).then(() => this.refresh.settled());
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.ctx.dispose();
      this.store.deactivateSelectedRunView();
    });
  }

  protected lastVersionNote(prefix: string): string {
    const at = this.ctx.lastLoadedAt();
    return at ? `${prefix} from ${formatClockTime(at)}.` : `${prefix}.`;
  }

  protected staleTitle(): string {
    return this.lastVersionNote("Couldn't refresh this run. You're seeing the last version");
  }
}
