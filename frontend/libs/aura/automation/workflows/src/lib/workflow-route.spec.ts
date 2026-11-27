import '@angular/compiler';
import { convertToParamMap, UrlSegment } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { AUTOMATIONS_TABS, workflowRouteView } from './workflow-route';

const segments = (...paths: string[]) => paths.map((path) => new UrlSegment(path, {}));

describe('workflowRouteView', () => {
  it('maps each workflows route to its page', () => {
    expect(workflowRouteView(convertToParamMap({}), convertToParamMap({}), segments('workflows'))).toEqual({ mode: 'list' });
    expect(workflowRouteView(convertToParamMap({}), convertToParamMap({ template: 'follow-up-later' }), segments('workflows', 'new'))).toEqual({ mode: 'editor', workflowId: 'new', templateId: 'follow-up-later' });
    expect(workflowRouteView(convertToParamMap({}), convertToParamMap({}), segments('workflows', 'new'))).toEqual({ mode: 'editor', workflowId: 'new', templateId: null });
    expect(workflowRouteView(convertToParamMap({ id: 'abc' }), convertToParamMap({ template: 'ignored' }), segments('workflows', 'abc'))).toEqual({ mode: 'editor', workflowId: 'abc', templateId: null });
    expect(workflowRouteView(convertToParamMap({ id: 'abc', instanceId: 'run-1' }), convertToParamMap({}), segments('workflows', 'abc', 'instances', 'run-1'))).toEqual({ mode: 'run', workflowId: 'abc', instanceId: 'run-1' });
  });

  it('keeps the exact Automations hub tabs', () => {
    expect(AUTOMATIONS_TABS).toEqual([
      { id: 'reminders', label: 'Reminders', route: '/reminders' },
      { id: 'briefings', label: 'Briefings', route: '/briefings' },
      { id: 'workflows', label: 'Workflows', route: '/workflows' },
    ]);
  });
});
