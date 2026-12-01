/* Test-only fixtures for the run history, run view and run-now specs. Fictional data. */
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { vi } from 'vitest';
import type { WorkflowDefinition, WorkflowInstance, WorkflowInstanceSummary, WorkflowRevision, WorkflowStepState } from '@aura/aura-api-client';
import type { WorkflowStudioApi } from './workflow-models';

/** JIT specs: load templateUrl / styleUrl files from this folder. */
export function resolveWorkflowTemplates(): Promise<void> {
  // Specs run from frontend/ (vitest.workspace.ts); import.meta.url is not a file URL under jsdom.
  const folder = resolvePath(process.cwd(), 'libs/aura/automation/workflows/src/lib');
  return resolveComponentResources((url) => Promise.resolve(readFileSync(resolvePath(folder, url), 'utf8')));
}

export const WF = 'wf-1';
const iso = (offsetMinutes: number): string => new Date(Date.now() + offsetMinutes * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export const workflowFixture: WorkflowDefinition = { id: WF, displayName: 'Friday wrap-up', status: 'active', latestRevisionId: 'rev-1', version: 2, createdAt: iso(-10000), updatedAt: iso(-100), retiredAt: null };

export const limitsFixture = { maxSteps: 8, maxAgentRuns: 1, agentRunDeadlineSeconds: 300, approvalLifetimeSeconds: 604800, waitHorizonSeconds: 2592000, instanceLifetimeSeconds: 2592000, maxDefinitionBytes: 65536, maxInstanceInputBytes: 32768, maxStepRecordBytes: 32768, maxCombinedValueBytes: 65536, maxCheckpointBytes: 8192, maxCheckpoints: 9, toolsEnabled: false, memoryEnabled: false, delegationEnabled: false, agentRunReplayEnabled: false } as const;

export function revisionFixture(inputFields: WorkflowRevision['inputFields'] = [{ name: 'notes', valueType: 'bounded_text' }, { name: 'send_at', valueType: 'instant' }]): WorkflowRevision {
  return {
    id: 'rev-1', workflowId: WF, revision: 4, displayName: 'Friday wrap-up', inputFields, limits: limitsFixture, status: 'published', version: 1, publishedAt: iso(-5000), retiredAt: null,
    steps: [
      { kind: 'agent_run', agentRevisionId: 'agent-1', instructions: 'Summarise my week.', input: { source: 'instance_input', field: 'notes' } },
      { kind: 'owner_approval' },
      { kind: 'wait_until', dueAt: { source: 'instance_input', field: 'send_at' } },
      { kind: 'owner_notification', content: { source: 'step_output', stepOrdinal: 1, field: 'output' } },
    ],
  };
}

export function step(ordinal: number, kind: WorkflowStepState['kind'], status: WorkflowStepState['status'], extra: Partial<WorkflowStepState> = {}): WorkflowStepState {
  return { ordinal, kind, stepExecutionId: `exec-${ordinal}`, status, effectOutcome: status === 'completed' ? 'completed' : 'not_attempted', recoveryCapabilities: [], replayUsed: false, result: null, startedAt: null, settledAt: null, ...extra };
}

export function runFixture(id: string, patch: Partial<WorkflowInstance> = {}): WorkflowInstance {
  return {
    id, workflowId: WF, revisionId: 'rev-1', input: { notes: 'Two quotes are in.', send_at: iso(60 * 24) }, status: 'waiting_for_approval', terminalOutcome: null, currentStepOrdinal: 2,
    steps: [
      step(1, 'agent_run', 'completed', { startedAt: iso(-30), settledAt: iso(-29), result: { status: 'completed', output: 'A short summary of the week.' } }),
      step(2, 'owner_approval', 'waiting_for_approval', { startedAt: iso(-29), recoveryCapabilities: ['cancel'] }),
      step(3, 'wait_until', 'pending'),
      step(4, 'owner_notification', 'pending'),
    ],
    completedEffects: [{ stepOrdinal: 1, stepKind: 'agent_run' }], checkpoints: [{ id: 'cp-1', stepOrdinal: 1, status: 'current', version: 1, createdAt: iso(-29) }], result: null,
    version: 6, admittedAt: iso(-30), deadlineAt: iso(60 * 24 * 20), updatedAt: iso(-29), terminalAt: null, ...patch,
  };
}

export function summaryOf(run: WorkflowInstance): WorkflowInstanceSummary {
  const { id, workflowId, revisionId, status, terminalOutcome, currentStepOrdinal, completedEffects, version, admittedAt, deadlineAt, updatedAt, terminalAt } = run;
  return { id, workflowId, revisionId, status, terminalOutcome, currentStepOrdinal, completedEffects, version, admittedAt, deadlineAt, updatedAt, terminalAt };
}

/** Fake transport: every call is a spy; runs are served from the given list. */
export function fakeWorkflowApi(runs: WorkflowInstance[], revision: WorkflowRevision | null = revisionFixture()) {
  const byId = (id: string) => runs.find((run) => run.id === id);
  const notFound = () => Object.assign(new Error('not found'), { status: 404 });
  const api = {
    list: vi.fn(async () => ({ items: [workflowFixture], nextCursor: null })),
    get: vi.fn(async () => (revision ? workflowFixture : { ...workflowFixture, latestRevisionId: null })),
    getRevision: vi.fn(async () => { if (!revision) throw notFound(); return revision; }),
    listInstances: vi.fn(async () => ({ items: runs.map(summaryOf), nextCursor: null })),
    getInstance: vi.fn(async (_workflowId: string, id: string) => { const run = byId(id); if (!run) throw notFound(); return run; }),
    startInstance: vi.fn(async (_workflowId: string, request: { input: Record<string, string> }) => runFixture('run-new', { status: 'queued', currentStepOrdinal: null, input: request.input })),
    cancelInstance: vi.fn(async (_workflowId: string, id: string) => ({ ...(byId(id) ?? runFixture(id)), status: 'cancel_requested' as const, version: 7 })),
    resolveInstance: vi.fn(async (_workflowId: string, id: string) => ({ ...(byId(id) ?? runFixture(id)), status: 'running' as const, version: 7 })),
    delete: vi.fn(async (scope: string) => ({ scope, deleted: true, tombstoneRetained: true, deletedAt: iso(0) })),
    createDraft: vi.fn(), cloneDraft: vi.fn(), getDraft: vi.fn(), updateDraft: vi.fn(), validateDraft: vi.fn(), publishDraft: vi.fn(), retireDefinition: vi.fn(), retireRevision: vi.fn(),
  };
  return api as typeof api & WorkflowStudioApi;
}

/** Lets pending promises and signal effects settle. */
export async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> {
  for (let index = 0; index < 4; index += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); }
  await fixture.whenStable(); fixture.detectChanges();
}

export const byText = <T extends Element = HTMLElement>(root: ParentNode, selector: string, text: string): T | undefined =>
  Array.from(root.querySelectorAll<T>(selector)).find((element) => element.textContent?.replace(/\s+/g, ' ').trim().includes(text));
