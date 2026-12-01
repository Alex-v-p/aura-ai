import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet, formatDate } from '@angular/common';
import { RouterLink } from '@angular/router';
import { BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, PillComponent, type AuraPillTone } from '@aura/shared/ui';
import type { WorkflowDefinition } from './workflow-models';
import { WorkflowStore } from './workflow-store';
import { WorkflowSystemBannerComponent } from './workflow-system-banner.component';
import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from './workflow-templates';

export interface WorkflowCardView {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly tone: AuraPillTone;
  readonly trigger: string;
  readonly updated: string;
  readonly stopped: boolean;
}

const stamp = (value: string): number => { const time = Date.parse(value); return Number.isFinite(time) ? time : 0; };

/** Sorts most recent activity first and stopped workflows last. Deleted ones never show. */
export function sortWorkflowsForList(items: ReadonlyArray<WorkflowDefinition>): ReadonlyArray<WorkflowDefinition> {
  return items
    .filter((item) => item.status !== 'deleted')
    .slice()
    .sort((a, b) => Number(a.status === 'retired') - Number(b.status === 'retired') || stamp(b.updatedAt) - stamp(a.updatedAt));
}

export function workflowUpdatedLabel(value: string, now: Date = new Date()): string {
  const time = stamp(value);
  if (!time) return '';
  const date = new Date(time);
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return `Updated today ${formatDate(date, 'HH:mm', 'en-US')}`;
  return `Updated ${formatDate(date, date.getFullYear() === now.getFullYear() ? 'EEE d MMM' : 'd MMM y', 'en-US')}`;
}

/**
 * The list endpoint returns only the name, status and last change of each
 * workflow, so the cards show those. Step counts and the last run need data the
 * list doesn't return (see backend-assumptions "Workflows"), so they are left out.
 */
export function workflowCardView(item: WorkflowDefinition, now: Date = new Date()): WorkflowCardView {
  const stopped = item.status === 'retired';
  const draft = !stopped && !item.latestRevisionId;
  return {
    id: item.id,
    name: item.displayName.trim() || 'Untitled workflow',
    status: stopped ? 'Stopped' : draft ? 'Draft' : 'Active',
    tone: stopped || draft ? 'neutral' : 'success',
    // Step counts and the last run are left out: the list endpoint doesn't return them.
    trigger: stopped ? "Stopped, it won't start again" : draft ? 'Save it to start running' : 'You start it with Run now',
    updated: workflowUpdatedLabel(item.updatedAt, now),
    stopped,
  };
}

type ListPhase = 'loading' | 'ready' | 'failed';

@Component({
  selector: 'aura-workflow-list',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, PillComponent, WorkflowSystemBannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-workflow-system-banner context="list" />
    @if (!signedOut()) {
      @switch (phase()) {
        @case ('loading') {
          <section class="wf-section" aria-labelledby="wf-yours">
            <h2 id="wf-yours" class="wf-section-title">Your workflows</h2>
            <aura-loading-state label="Loading workflows…" skeleton="card" [count]="3" />
          </section>
        }
        @case ('failed') {
          <aura-error-state title="Workflows are unavailable" message="Aura can't reach your workflows right now. Nothing was lost." (retry)="reload()" />
        }
        @default {
          <p class="wf-intro">{{ intro }}</p>
          @if (cards().length) {
            <section class="wf-section" aria-labelledby="wf-yours">
              <div class="wf-section-head">
                <h2 id="wf-yours" class="wf-section-title">Your workflows</h2>
                <span class="aura-meta">{{ countLabel() }}</span>
              </div>
              <ul class="wf-grid" role="list">
                @for (card of cards(); track card.id) {
                  <li>
                    <a class="aura-card interactive wf-card" [class.is-stopped]="card.stopped" [routerLink]="['/workflows', card.id]">
                      <div class="wf-card-head">
                        <h3 class="wf-card-title aura-truncate" [attr.title]="card.name">{{ card.name }}</h3>
                        <aura-pill [tone]="card.tone">{{ card.status }}</aura-pill>
                      </div>
                      <div class="wf-facts">
                        <span><aura-icon [name]="card.stopped ? 'pause' : 'play'" [size]="16" />{{ card.trigger }}</span>
                        @if (card.updated) { <span><aura-icon name="clock" [size]="16" />{{ card.updated }}</span> }
                      </div>
                    </a>
                  </li>
                }
              </ul>
            </section>
            <ng-container [ngTemplateOutlet]="gallery" />
          } @else {
            <!-- No workflows yet: templates come first because they are the fastest start (W2WfStatesList). -->
            <ng-container [ngTemplateOutlet]="gallery" />
            <aura-empty-state icon="workflow" title="No workflows yet" [message]="emptyMessage">
              <a auraButton variant="secondary" routerLink="/workflows/new" icon="plus">New workflow</a>
            </aura-empty-state>
          }
        }
      }
    }

    <ng-template #gallery>
          <section class="wf-section" aria-labelledby="wf-templates">
            <div class="wf-section-head">
              <h2 id="wf-templates" class="wf-section-title">Start from a template</h2>
              <aura-badge kind="new" />
            </div>
            <p class="aura-muted wf-section-note">Pick one, change what you like, then save. Nothing runs until you do.</p>
            <ul class="wf-templates" role="list">
              @for (template of templates; track template.id) {
                <li>
                  <a class="aura-card interactive wf-template" routerLink="/workflows/new" [queryParams]="{ template: template.id }"
                    [attr.aria-label]="'Use template: ' + template.name" [attr.aria-describedby]="'wf-template-' + template.id">
                    <span class="wf-template-icon" aria-hidden="true"><aura-icon [name]="template.icon" [size]="18" /></span>
                    <h3 class="wf-card-title">{{ template.name }}</h3>
                    <span class="aura-muted wf-template-copy" [id]="'wf-template-' + template.id">{{ template.description }} {{ stepsLabel(template) }}</span>
                    <span class="wf-template-use" aria-hidden="true">Use template</span>
                  </a>
                </li>
              }
            </ul>
          </section>
    </ng-template>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
    .wf-intro { color: var(--text-muted); margin: 0; max-width: 70ch; }
    .wf-section { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .wf-section-head { align-items: center; display: flex; flex-wrap: wrap; gap: 8px 12px; }
    .wf-section-title { color: var(--text); font: var(--text-section); margin: 0; }
    .wf-section-note { font: var(--text-meta); margin: -4px 0 0; }
    .wf-grid, .wf-templates { display: grid; gap: 16px; list-style: none; margin: 0; padding: 0; }
    .wf-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); }
    .wf-templates { grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr)); }
    .wf-grid > li, .wf-templates > li { display: flex; min-width: 0; }
    .wf-card, .wf-template { color: var(--text); display: flex; flex: 1 1 auto; flex-direction: column; gap: 12px; min-width: 0; }
    .wf-card:focus-visible, .wf-template:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .wf-card-head { align-items: flex-start; display: flex; gap: 12px; justify-content: space-between; min-width: 0; }
    .wf-card-title { color: var(--text); font: var(--text-card-title); margin: 0; min-width: 0; }
    .wf-facts { color: var(--text-muted); display: flex; flex-direction: column; font: var(--text-meta); gap: 6px; }
    .wf-facts > span { align-items: center; display: flex; gap: 8px; min-width: 0; }
    .wf-facts aura-icon { flex: 0 0 auto; }
    .wf-template { align-items: flex-start; }
    .wf-template-icon { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; height: 36px; justify-content: center; width: 36px; }
    .wf-template-copy { font: var(--text-meta); }
    .wf-template-use { color: var(--accent-text); font: var(--text-label); margin-top: auto; }
    .wf-template:hover .wf-template-use { text-decoration: underline; }
  `],
})
export class WorkflowListComponent implements OnInit {
  readonly store = inject(WorkflowStore);
  readonly templates = WORKFLOW_TEMPLATES;
  readonly intro = "A workflow is a short list of steps Aura follows for you, like writing a summary and asking you before it's shared.";
  readonly emptyMessage = 'Start from a template above, or build your own with up to 8 steps.';
  readonly phase = signal<ListPhase>('loading');
  readonly signedOut = computed(() => this.store.errorStatus() === 401 || this.store.errorStatus() === 403);
  readonly cards = computed(() => { const now = new Date(); return sortWorkflowsForList(this.store.workflows().items).map((item) => workflowCardView(item, now)); });
  readonly countLabel = computed(() => { const count = this.cards().length; return count === 1 ? '1 workflow' : `${count} workflows`; });

  ngOnInit(): void { void this.reload(); }

  async reload(): Promise<void> {
    this.phase.set('loading');
    const loaded = await this.store.load();
    if (loaded) { this.phase.set('ready'); return; }
    const status = this.store.status();
    // A newer load (live update or session change) superseded this one: it owns the result.
    this.phase.set(status === 'error' || status === 'unavailable' ? 'failed' : 'ready');
  }

  stepsLabel(template: WorkflowTemplate): string { return `${template.steps.length} steps: ${template.steps.join(', ')}.`; }
}
