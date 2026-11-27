import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { combineLatest, map } from 'rxjs';
import { ButtonComponent, PageComponent, PageHeaderComponent, StatePanelComponent } from '@aura/shared/ui';
import { WorkflowStore } from './workflow-store';
import { WorkflowListComponent } from './workflow-list.component';
import { WorkflowEditorComponent } from './workflow-editor.component';
import { WorkflowRunViewComponent } from './workflow-run-view.component';
import { AUTOMATIONS_TABS, workflowRouteView, type WorkflowRouteView } from './workflow-route';

const NO_ACCESS_TITLE: Record<WorkflowRouteView['mode'], string> = {
  list: "You don't have access to workflows",
  editor: "You don't have access to this workflow",
  run: "You don't have access to this run",
};

/**
 * Routed host for /workflows, /workflows/new, /workflows/:id and
 * /workflows/:id/instances/:instanceId. It frames the page (Automations header
 * and hub tabs), owns the live-update stream lifecycle and the no-access state,
 * and renders the list, editor or run view for the route. Each child loads its
 * own data and shows its own banners and not-found state.
 */
@Component({
  selector: 'aura-workflow-studio',
  standalone: true,
  imports: [RouterLink, ButtonComponent, StatePanelComponent, PageComponent, PageHeaderComponent, WorkflowListComponent, WorkflowEditorComponent, WorkflowRunViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header title="Automations" [description]="view().mode === 'list' ? 'Things Aura does for you on its own.' : ''"
        [tabs]="tabs" tabsLabel="Automations" activeTab="workflows">
        @if (view().mode === 'list' && !blocked()) {
          <a auraButton variant="primary" icon="plus" routerLink="/workflows/new">New workflow</a>
        }
      </aura-page-header>
      @if (forbidden()) {
        <!-- Same panel aura-no-permission renders, with the W2WfStatesSystem title ("You don't have access to …"):
             aura-no-permission can only say "You can't {action}". -->
        <aura-state-panel icon="lock" tone="neutral" border="solid" layout="centered" [title]="noAccessTitle()"
          message="Ask the owner of this Aura to give you access, then check again.">
          <div class="no-access-actions">
            <button auraButton type="button" icon="refresh" [busy]="checking()" (click)="checkAgain()">Check again</button>
            @if (view().mode !== 'list') { <a auraButton variant="ghost" icon="arrow-left" routerLink="/workflows">All workflows</a> }
          </div>
        </aura-state-panel>
      } @else {
        @switch (view().mode) {
          @case ('list') { <aura-workflow-list /> }
          @case ('editor') { <aura-workflow-editor [workflowId]="editorId()" [templateId]="templateId()" /> }
          @case ('run') { <aura-workflow-run-view [workflowId]="runIds().workflowId" [instanceId]="runIds().instanceId" /> }
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; min-height: 100%; }
    .no-access-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
  `],
})
export class WorkflowStudioComponent {
  readonly store = inject(WorkflowStore);
  readonly tabs = AUTOMATIONS_TABS;
  private readonly route = inject(ActivatedRoute);
  readonly view = toSignal(
    combineLatest([this.route.paramMap, this.route.queryParamMap, this.route.url]).pipe(map(([params, query, url]) => workflowRouteView(params, query, url))),
    { initialValue: workflowRouteView(this.route.snapshot.paramMap, this.route.snapshot.queryParamMap, this.route.snapshot.url) },
  );
  readonly editorId = computed(() => { const view = this.view(); return view.mode === 'editor' ? view.workflowId : 'new'; });
  readonly templateId = computed(() => { const view = this.view(); return view.mode === 'editor' ? view.templateId : null; });
  readonly runIds = computed(() => { const view = this.view(); return view.mode === 'run' ? view : { workflowId: '', instanceId: '' }; });
  readonly forbidden = computed(() => this.store.errorStatus() === 403);
  readonly blocked = computed(() => this.forbidden() || this.store.errorStatus() === 401);
  readonly noAccessTitle = computed(() => NO_ACCESS_TITLE[this.view().mode]);
  readonly checking = signal(false);

  constructor() {
    // A session reset (sign-out, 401/403) stops the stream; react only to resets after this page opened.
    const openedAtEpoch = this.store.resetEpoch();
    effect(() => { const epoch = this.store.resetEpoch(); if (epoch !== openedAtEpoch) untracked(() => this.store.stopLive()); });
    void this.store.loadAgents();
    this.store.startLive();
  }

  /** Asks the server again; when access is back the page body renders and reloads itself. */
  async checkAgain(): Promise<void> {
    if (this.checking()) return;
    this.checking.set(true);
    let allowed = false;
    try { allowed = await this.store.load(); } finally { this.checking.set(false); }
    if (allowed) this.store.startLive();
  }
}

export { WorkflowStudioComponent as WorkflowStudioPageComponent };
