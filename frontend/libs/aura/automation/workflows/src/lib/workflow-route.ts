import type { ParamMap, UrlSegment } from '@angular/router';
import type { AuraTab } from '@aura/shared/ui';

/** Automations hub tabs. Each Automations lib keeps its own copy (libs can't import each other). */
export const AUTOMATIONS_TABS: ReadonlyArray<AuraTab> = [
  { id: 'reminders', label: 'Reminders', route: '/reminders' },
  { id: 'briefings', label: 'Briefings', route: '/briefings' },
  { id: 'workflows', label: 'Workflows', route: '/workflows' },
];

export type WorkflowRouteView =
  | { readonly mode: 'list' }
  | { readonly mode: 'editor'; readonly workflowId: string; readonly templateId: string | null }
  | { readonly mode: 'run'; readonly workflowId: string; readonly instanceId: string };

/**
 * Maps the four /workflows routes (app.routes.ts) to the page they show:
 * /workflows, /workflows/new(?template=id), /workflows/:id and
 * /workflows/:id/instances/:instanceId.
 */
export function workflowRouteView(params: ParamMap, query: ParamMap, url: ReadonlyArray<UrlSegment>): WorkflowRouteView {
  const workflowId = params.get('id');
  const instanceId = params.get('instanceId');
  if (workflowId && instanceId) return { mode: 'run', workflowId, instanceId };
  if (workflowId) return { mode: 'editor', workflowId, templateId: null };
  if (url.some((segment) => segment.path === 'new')) return { mode: 'editor', workflowId: 'new', templateId: query.get('template') || null };
  return { mode: 'list' };
}
