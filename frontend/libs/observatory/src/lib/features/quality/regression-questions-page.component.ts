import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadMoreComponent,
  PageComponent,
  PageHeaderComponent,
  SkeletonComponent,
} from '@aura/shared/ui';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { QualityApi } from './quality-api';
import { ObsQualityBreadcrumbComponent } from './quality-breadcrumb.component';
import { FULL_LIMITS, loadQualityChange, type QualityChange } from './quality-change';
import { QualityEntryLoader } from './quality-entry-loader';
import { ObsQualityQuestionComponent } from './quality-question.component';
import { ObsQualityRegressionDetailsComponent } from './quality-regression-details.component';
import { gotWorseRow, newlyFailingCount, type GotWorseRow } from './quality-view';

const PAGE_SIZE = 50;

/** All changed questions of one Got worse entry (OBS-Q-03), /quality/regressions/:id/questions. */
@Component({
  selector: 'obs-quality-regression-questions-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadMoreComponent,
    PageComponent,
    PageHeaderComponent,
    SkeletonComponent,
    ObsQualityBreadcrumbComponent,
    ObsQualityQuestionComponent,
    ObsQualityRegressionDetailsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-quality-breadcrumb [items]="crumbs()" />
      @switch (loader.state()) {
        @case ('not-found') {
          <aura-page-header title="We can't find this change" description="It may be older than the last 13 weeks, or the link is incomplete." />
          <div><a auraButton variant="primary" routerLink="/quality">Back to Quality</a></div>
        }
        @case ('error') {
          <aura-page-header title="All changed questions" />
          <aura-error-state title="Couldn't load the questions" message="The Observatory didn't answer. Nothing was lost." (retry)="loader.retry()" />
        }
        @default {
          @if (row(); as current) {
            <aura-page-header [title]="title()" [description]="description()">
              <a auraButton [routerLink]="['/quality/regressions', current.regressionId]">Back to what changed</a>
            </aura-page-header>
            @switch (state()) {
              @case ('loading') {
                <div class="list" role="status" aria-busy="true" aria-label="Loading questions"><aura-skeleton variant="card" [count]="4" /></div>
              }
              @case ('error') {
                <aura-error-state title="Couldn't load the questions" message="The Observatory didn't answer. Nothing was lost." (retry)="retry()" />
              }
              @default {
                @if (!questions().length) {
                  <aura-empty-state
                    icon="circle-check"
                    title="No questions changed"
                    message="Every question that passed before still passes. Only the totals moved."
                  >
                    <a auraButton routerLink="/quality" [queryParams]="{ change: current.regressionId }">Back to Quality</a>
                  </aura-empty-state>
                } @else {
                  <ul class="list" role="list">
                    @for (question of shownQuestions(); track question.key) {
                      <li><obs-quality-question [question]="question" [number]="change()?.numbers.get(question.caseId) ?? null" /></li>
                    }
                  </ul>
                  <aura-load-more
                    [shown]="shownQuestions().length"
                    [total]="questions().length"
                    [hasMore]="shownQuestions().length < questions().length"
                    itemLabel="questions"
                    (loadMore)="shown.set(shown() + pageSize)"
                  />
                  <p class="note">
                    The question text isn't collected yet, so questions are numbered.
                    @if (change()?.partial) { Only the first check runs were compared, so the list may be incomplete. }
                  </p>
                }
              }
            }
            <obs-quality-regression-details [row]="current" [decision]="change()?.decision ?? null" [attribution]="change()?.attribution ?? null" />
          } @else {
            <aura-page-header title="All changed questions" />
            <div class="list" role="status" aria-busy="true" aria-label="Loading questions"><aura-skeleton variant="card" [count]="4" /></div>
          }
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .list { display: flex; flex-direction: column; gap: var(--space-3); max-width: 760px; list-style: none; margin: 0; padding: 0; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class ObsQualityRegressionQuestionsPageComponent {
  /** Route param (withComponentInputBinding). Decorator input: the vitest JIT renderer only binds those. */
  @Input() set regressionId(value: string) { this.loader.setId(value); }

  readonly pageSize = PAGE_SIZE;
  private readonly api = inject(QualityApi);
  private readonly refresh = inject(ObsRefreshService);
  readonly loader = new QualityEntryLoader(this.api, this.refresh, inject(DestroyRef));
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  readonly change = signal<QualityChange | null>(null);
  readonly shown = signal(PAGE_SIZE);
  private readonly tick = signal(0);
  private controller: AbortController | null = null;

  readonly row = computed<GotWorseRow | null>(() => {
    const entry = this.loader.entry();
    return entry ? gotWorseRow(entry) : null;
  });
  readonly questions = computed(() => this.change()?.questions ?? []);
  readonly shownQuestions = computed(() => this.questions().slice(0, this.shown()));
  readonly title = computed(() => {
    const row = this.row();
    if (!row) return 'All changed questions';
    const failing = newlyFailingCount(this.questions());
    if (this.state() !== 'ready' || failing === 0) return `All changed questions: ${row.title}`;
    return `${failing.toLocaleString('en-GB')} ${failing === 1 ? 'question now fails' : 'questions now fail'} in ${row.title}`;
  });
  readonly description = computed(() => {
    const cause = this.change()?.cause;
    return `Compared with the baseline check run.${cause ? ` ${cause}` : ''}`;
  });
  readonly crumbs = computed(() => {
    const row = this.row();
    return [
      { label: 'Quality', link: '/quality' },
      row ? { label: `${row.title}: what changed`, link: ['/quality/regressions', row.regressionId] } : { label: 'What changed' },
      { label: 'All changed questions' },
    ];
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.controller?.abort());
    effect(() => {
      const entry = this.loader.entry();
      this.tick();
      if (entry) untracked(() => void this.load());
    });
  }

  retry(): void { this.tick.update((value) => value + 1); }

  private async load(): Promise<void> {
    const entry = this.loader.entry();
    if (!entry) return;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.state.set('loading');
    try {
      const change = await loadQualityChange(this.api, entry, controller.signal, FULL_LIMITS);
      if (controller.signal.aborted) return;
      this.change.set(change);
      this.shown.set(PAGE_SIZE);
      this.state.set('ready');
    } catch {
      if (controller.signal.aborted) return;
      this.state.set('error');
    }
  }
}
