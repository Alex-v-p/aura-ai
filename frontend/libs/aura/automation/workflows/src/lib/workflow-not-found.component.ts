import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, StatePanelComponent } from '@aura/shared/ui';

export type WorkflowNotFoundKind = 'workflow' | 'run';

/**
 * 404 page body for a workflow or a run (W2WfStatesSystem, design-summary 6a).
 * A run links back to its workflow when `workflowId` is known, otherwise to the list.
 */
@Component({
  selector: 'aura-workflow-not-found',
  standalone: true,
  imports: [RouterLink, ButtonComponent, StatePanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-state-panel layout="centered" border="solid" icon="search" tone="neutral" [title]="title" [message]="message" [headingLevel]="headingLevel">
      <a auraButton variant="secondary" icon="arrow-left" [routerLink]="backLink">{{ backLabel }}</a>
    </aura-state-panel>
  `,
  styles: [':host { display: block; min-width: 0; }'],
})
export class WorkflowNotFoundComponent {
  @Input() kind: WorkflowNotFoundKind = 'workflow';
  /** Run only: the workflow the run belonged to, for the way back. */
  @Input() workflowId: string | null = null;
  /** Run only: the workflow's name, shown as "Back to {name}". */
  @Input() workflowName: string | null = null;
  @Input() headingLevel: 2 | 3 = 2;

  get title(): string { return this.kind === 'run' ? "We can't find this run" : "We can't find this workflow"; }
  get message(): string {
    if (this.kind !== 'run') return 'It may have been deleted, or the link is wrong.';
    // Only say the workflow is still there when the page could load its name.
    const workflowKnown = Boolean(this.workflowId && this.workflowName?.trim());
    return workflowKnown
      ? 'It may have been cleared. The workflow is still there. Any parts of the run that are still kept can be cleared from Run history.'
      : 'It may have been cleared, or the link is wrong.';
  }
  get backLink(): ReadonlyArray<string> { return this.kind === 'run' && this.workflowId ? ['/workflows', this.workflowId] : ['/workflows']; }
  get backLabel(): string {
    // "All workflows" matches the editor's back link and W2WfStatesSystem / test plan step 237.
    if (this.kind !== 'run' || !this.workflowId) return 'All workflows';
    const name = this.workflowName?.trim();
    return name ? `Back to ${name}` : 'Back to the workflow';
  }
}
