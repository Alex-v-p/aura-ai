import { provideAppInitializer, signal, type Provider } from '@angular/core';
import { RouterOutlet, provideRouter, withHashLocation, type Routes } from '@angular/router';
import { applicationConfig, moduleMetadata } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import type {
  AgentCollection, BriefingCapabilities, BriefingOccurrence, BriefingResult, BriefingSchedule, Reminder, ReminderOccurrence, ReminderSeries,
  WorkflowDefinition, WorkflowInstance, WorkflowRevision, WorkflowStepState,
} from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import { CalendarStore } from '@aura/aura/integrations/calendar';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import { AuraRemindersApi, RemindersPageComponent, type RemindersApi } from '@aura/aura/automation/reminders';
import { BRIEFING_API, BriefingsPageComponent, type BriefingApi } from '@aura/aura/automation/briefings';
import { WORKFLOW_STUDIO_API, WorkflowStudioPageComponent, type WorkflowStudioApi } from '@aura/aura/automation/workflows';

/**
 * The redesigned Automations hub (Reminders, Briefings, Workflows). Every story boots the real
 * routed page through the real router at a start address (hash location, so the Storybook iframe
 * URL is left alone) and fakes only the API layer, so the real stores run. Data is fictional.
 */

// ---------------------------------------------------------------- shared helpers

const NOW = Date.now();
const at = (hours: number): string => new Date(NOW + hours * 3_600_000).toISOString();
const ago = (hours: number): string => at(-hours);
const pending = <T>(): Promise<T> => new Promise<T>(() => undefined);
class StoryApiError extends Error { constructor(readonly status: number, message: string) { super(message); this.name = 'StoryApiError'; } }
const unavailable = (): Promise<never> => Promise.reject(new StoryApiError(503, 'Unavailable in this story.'));
const notFound = (): Promise<never> => Promise.reject(new StoryApiError(404, 'Not found in this story.'));

const routes: Routes = [
  { path: 'reminders', component: RemindersPageComponent },
  { path: 'reminders/series/:seriesId', component: RemindersPageComponent },
  { path: 'reminders/:id', component: RemindersPageComponent },
  { path: 'briefings', component: BriefingsPageComponent },
  { path: 'briefings/new', component: BriefingsPageComponent },
  { path: 'briefings/:id/occurrences/:occurrenceId', component: BriefingsPageComponent },
  { path: 'briefings/:id', component: BriefingsPageComponent },
  { path: 'workflows', component: WorkflowStudioPageComponent },
  { path: 'workflows/new', component: WorkflowStudioPageComponent },
  { path: 'workflows/:id/instances/:instanceId', component: WorkflowStudioPageComponent },
  { path: 'workflows/:id', component: WorkflowStudioPageComponent },
  { path: '**', children: [] },
];

/** Boots the app at `start` (e.g. `/workflows/new?template=follow-up-later`) with the given fakes. */
const screen = (start: string, providers: ReadonlyArray<Provider>) => applicationConfig({
  providers: [
    provideAppInitializer(() => { if (typeof window !== 'undefined') window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${start}`); }),
    provideRouter(routes, withHashLocation()),
    ...sourceStores(),
    ...providers,
  ],
});

/** Other areas' stores that the briefing pages read (assistants, calendars, files). */
function sourceStores(): Provider[] {
  const agent = {
    id: 'agent-story', displayName: 'Aura', status: 'active', version: 1, currentRevisionId: 'agent-revision-story',
    revisions: [{ profileId: 'agent-story', revisionId: 'agent-revision-story', revision: 3, displayName: 'Aura', status: 'active', purpose: 'Everyday help', behavioralInstructions: '', personaRevisionId: 'persona-story', promptBundleRevisionId: 'prompt-story', modelPolicyRevisionId: 'model-story', toolPolicyRevisionId: 'tool-policy-story', createdAt: ago(400) }],
  };
  return [
    { provide: AgentStore, useValue: { activeAgents: signal([agent]), agents: signal([agent]), loading: signal(false), load: async () => undefined } },
    { provide: CalendarStore, useValue: { connection: signal({ status: 'connected', readsEnabled: true }), connected: signal(true), calendars: signal([{ id: 'calendar-story', displayName: 'Home', selected: true }]), calendarsComplete: signal(true), requestState: signal('idle'), error: signal(null), load: async () => undefined, discoverCalendars: async () => undefined } },
    { provide: DocumentsStore, useValue: { documents: signal({ items: [{ id: 'document-story', filename: 'Garden plan.md', status: 'ready' }], nextCursor: null }), loading: signal(false), error: signal(null), authRequired: signal(false), permissionDenied: signal(false), load: async () => undefined, loadMore: async () => undefined } },
  ];
}

const meta: Meta = {
  title: 'Aura/Automations',
  parameters: { layout: 'fullscreen' },
  decorators: [moduleMetadata({ imports: [RouterOutlet] })],
  render: () => ({ template: '<router-outlet />' }),
};
export default meta;
type Story = StoryObj;

// ---------------------------------------------------------------- reminders

const reminder = (id: string, content: string, dueAt: string, patch: Partial<Reminder> = {}): Reminder => ({
  id, content, dueAt, status: 'scheduled', version: 1, createdAt: ago(48), updatedAt: ago(48), firedAt: null, completedAt: null, canceledAt: null, ...patch,
});
const upcomingReminders = [
  reminder('reminder-books', 'Bring the library books back', at(3)),
  reminder('reminder-bins', 'Put the bins out', at(26)),
  reminder('reminder-call', 'Call Sam about the weekend', at(75)),
];
const historyReminders = [
  reminder('reminder-dentist', 'Call the dentist', ago(30), { status: 'completed', version: 2, firedAt: ago(30), completedAt: ago(29) }),
  reminder('reminder-parcel', 'Pick up the parcel', ago(80), { status: 'canceled', version: 2, canceledAt: ago(82) }),
];
const plantsSeries = (status: ReminderSeries['status'] = 'active'): ReminderSeries => ({
  id: 'series-plants', content: 'Water the plants', status, version: 2, readableRule: 'Every week on Monday and Thursday',
  recurrence: { frequency: 'weekly', interval: 1, weekdays: [1, 4], monthDay: null, localStart: '2026-10-08T18:30:00', timeZone: 'Europe/Brussels', count: null, endDate: null },
  timeZone: 'Europe/Brussels', localStart: '2026-10-08T18:30:00', nextOccurrence: status === 'active' ? at(20) : null, nextReminderId: status === 'active' ? 'reminder-plants-next' : null,
  missedCount: 0, occurrenceCount: 6, count: null, endDate: null, createdAt: ago(900), updatedAt: ago(24), pausedAt: status === 'paused' ? ago(24) : null, completedAt: null, canceledAt: null,
});
const plantsOccurrence = (sequence: number, hoursAgo: number, outcome: ReminderOccurrence['outcome']): ReminderOccurrence => ({
  id: `occurrence-plants-${sequence}`, seriesId: 'series-plants', reminderId: `reminder-plants-${sequence}`, sequence, outcome, localDueAt: '2026-10-08T18:30:00', dueAt: ago(hoursAgo),
  occurredAt: ago(hoursAgo), createdAt: ago(hoursAgo + 72), updatedAt: ago(hoursAgo), skippedAt: outcome === 'skipped' ? ago(hoursAgo) : null, firedAt: outcome === 'skipped' ? null : ago(hoursAgo), completedAt: outcome === 'completed' ? ago(hoursAgo - 1) : null,
});

type ReminderFixture = { readonly upcoming?: ReadonlyArray<Reminder>; readonly history?: ReadonlyArray<Reminder>; readonly series?: ReadonlyArray<ReminderSeries>; readonly mode?: 'ok' | 'loading' | 'error' };

function remindersApi(fixture: ReminderFixture = {}): RemindersApi {
  const upcoming = fixture.upcoming ?? upcomingReminders;
  const history = fixture.history ?? historyReminders;
  const series = fixture.series ?? [plantsSeries()];
  const all = [...upcoming, ...history];
  const page = <T>(items: ReadonlyArray<T>) => Promise.resolve({ items, nextCursor: null });
  const gate = <T>(value: () => Promise<T>): Promise<T> => fixture.mode === 'loading' ? pending<T>() : fixture.mode === 'error' ? unavailable() : value();
  const find = (id: string): Promise<Reminder> => { const item = all.find((entry) => entry.id === id); return item ? Promise.resolve(item) : notFound(); };
  const findSeries = (id: string): Promise<ReminderSeries> => { const item = series.find((entry) => entry.id === id); return item ? Promise.resolve(item) : notFound(); };
  return {
    list: (view) => gate(() => page(view === 'upcoming' ? upcoming : history)),
    get: find,
    create: async (content, dueAt) => reminder('reminder-new', content, dueAt),
    complete: async (id) => ({ ...(await find(id)), status: 'completed', version: 2, completedAt: new Date().toISOString() }),
    cancel: async (id) => ({ ...(await find(id)), status: 'canceled', version: 2, canceledAt: new Date().toISOString() }),
    update: async (id, body) => ({ ...(await find(id)), ...(body.content ? { content: body.content } : {}), ...(body.dueAt ? { dueAt: body.dueAt } : {}), version: 2 }),
    snooze: async (id, until) => ({ ...(await find(id)), dueAt: until, version: 2 }),
    listSeries: () => gate(() => page(series)),
    createSeries: async () => plantsSeries(),
    getSeries: findSeries,
    listOccurrences: () => page([plantsOccurrence(6, 60, 'completed'), plantsOccurrence(5, 130, 'skipped'), plantsOccurrence(4, 228, 'completed')]),
    updateSeries: (id) => findSeries(id),
    pauseSeries: async (id) => ({ ...(await findSeries(id)), status: 'paused', version: 3 }),
    resumeSeries: async (id) => ({ ...(await findSeries(id)), status: 'active', version: 3 }),
    skipNextSeriesOccurrence: (id) => findSeries(id),
    cancelSeries: async (id) => ({ ...(await findSeries(id)), status: 'canceled', version: 3 }),
  };
}
const reminders = (start: string, fixture?: ReminderFixture) => screen(start, [{ provide: AuraRemindersApi, useValue: remindersApi(fixture) }]);

export const RemindersUpcoming: Story = { name: 'Reminders · Upcoming', decorators: [reminders('/reminders')] };
export const RemindersEmpty: Story = { name: 'Reminders · Upcoming, empty', decorators: [reminders('/reminders', { upcoming: [], history: [], series: [] })] };
export const RemindersLoading: Story = { name: 'Reminders · Loading', decorators: [reminders('/reminders', { mode: 'loading' })] };
export const RemindersError: Story = { name: 'Reminders · Unavailable', decorators: [reminders('/reminders', { mode: 'error' })] };
export const RemindersHistory: Story = { name: 'Reminders · History', decorators: [reminders('/reminders?view=history')] };
export const RemindersComposer: Story = { name: 'Reminders · New reminder', decorators: [reminders('/reminders?new=1')] };
export const ReminderDetail: Story = { name: 'Reminders · Reminder detail', decorators: [reminders('/reminders/reminder-books')] };
export const ReminderSeriesView: Story = { name: 'Reminders · Repeating reminder', decorators: [reminders('/reminders/series/series-plants')] };
export const ReminderSeriesPaused: Story = { name: 'Reminders · Repeating reminder, paused', decorators: [reminders('/reminders/series/series-plants', { series: [plantsSeries('paused')] })] };

// ---------------------------------------------------------------- briefings

const capabilities: BriefingCapabilities = { executionPolicyRevisionId: 'e80e8c61-575a-5a8c-862e-0c7cc91baa61', executionPolicyRevision: 'briefing-execution-v1', deadlineSeconds: 300, maxOutputTokens: 16384, maxOutputChars: 32768, cadenceKind: 'daily', memoryEnabled: false, toolsEnabled: false };
const morningBriefing: BriefingSchedule = {
  id: 'schedule-morning', displayName: 'Morning briefing', status: 'active', version: 3,
  cadence: { kind: 'daily', localTime: '08:00', timeZone: 'Europe/Brussels' },
  sources: { includeReminders: true, calendarIds: ['calendar-story'], documentIds: ['document-story'] },
  agentRevisionId: 'agent-revision-story',
  executionPolicies: { executionPolicyRevisionId: capabilities.executionPolicyRevisionId, promptBundleRevisionId: 'prompt-story', modelPolicyRevisionId: 'model-story', toolPolicyRevisionId: 'tool-policy-story' },
  nextDueAt: at(14), createdAt: ago(500), updatedAt: ago(30), deletedAt: null,
};
const weekendBriefing: BriefingSchedule = { ...morningBriefing, id: 'schedule-weekend', displayName: 'Weekend plans', status: 'paused', cadence: { kind: 'daily', localTime: '09:30', timeZone: 'Europe/Brussels' }, nextDueAt: null };
const pastBriefing = (sequence: number, hoursAgo: number, status: BriefingOccurrence['status'] = 'completed'): BriefingOccurrence => ({
  id: `occurrence-${sequence}`, scheduleId: morningBriefing.id, sequence, status, version: 2, dueAt: ago(hoursAgo), dueLocalDate: ago(hoursAgo).slice(0, 10), dueLocalTime: '08:00', timeZone: 'Europe/Brussels',
  sourceCompleteness: status === 'partial' ? 'partial' : 'complete', runId: `run-${sequence}`, resultId: status === 'failed' ? null : `result-${sequence}`,
  createdAt: ago(hoursAgo), updatedAt: ago(hoursAgo), startedAt: ago(hoursAgo), finishedAt: ago(hoursAgo - 0.05),
});
const pastBriefings = [pastBriefing(12, 10), pastBriefing(11, 34, 'partial'), pastBriefing(10, 58, 'failed')];
const briefingResult = (occurrence: BriefingOccurrence): BriefingResult => ({
  id: occurrence.resultId ?? 'result-none', scheduleId: occurrence.scheduleId, occurrenceId: occurrence.id, runId: occurrence.runId, status: occurrence.status === 'partial' ? 'partial' : 'completed', version: 1,
  sourceCompleteness: occurrence.sourceCompleteness, createdAt: occurrence.dueAt, updatedAt: occurrence.dueAt, deletedAt: null,
  content: 'Good morning. You have two things today: bring the library books back before 17:00, and water the plants this evening. Your calendar is free after lunch.',
});

function briefingApi(schedules: ReadonlyArray<BriefingSchedule>): BriefingApi {
  const find = (id: string): Promise<BriefingSchedule> => { const item = schedules.find((entry) => entry.id === id); return item ? Promise.resolve(item) : notFound(); };
  const receipt = (scope: 'schedule' | 'history' | 'result') => ({ deletionId: 'deletion-story', scope, scheduleId: morningBriefing.id, occurrenceId: null, resultId: null, deletedAt: new Date().toISOString() } as never);
  return {
    capabilities: async () => capabilities,
    list: async (status) => ({ items: status ? schedules.filter((item) => item.status === status) : schedules, nextCursor: null }),
    get: find,
    create: async (request) => ({ ...morningBriefing, id: 'schedule-new', displayName: request.displayName }),
    pause: async (id) => ({ ...(await find(id)), status: 'paused', version: 4 }),
    resume: async (id) => ({ ...(await find(id)), status: 'active', version: 4 }),
    deleteSchedule: async () => receipt('schedule'),
    requestNow: async () => ({ ...pastBriefing(13, 0, 'scheduled'), resultId: null }),
    occurrences: async (id) => ({ items: id === morningBriefing.id ? pastBriefings : [], nextCursor: null }),
    occurrence: async (_scheduleId, occurrenceId) => { const item = pastBriefings.find((entry) => entry.id === occurrenceId); return item ?? notFound(); },
    deleteHistory: async () => receipt('history'),
    result: async (id) => { const occurrence = pastBriefings.find((entry) => entry.resultId === id); return occurrence ? briefingResult(occurrence) : notFound(); },
    deleteResult: async () => receipt('result'),
  };
}
const briefings = (start: string, schedules: ReadonlyArray<BriefingSchedule> = [morningBriefing, weekendBriefing]) => screen(start, [{ provide: BRIEFING_API, useValue: briefingApi(schedules) }]);

export const BriefingsList: Story = { name: 'Briefings · List', decorators: [briefings('/briefings')] };
export const BriefingsEmpty: Story = { name: 'Briefings · List, empty', decorators: [briefings('/briefings', [])] };
export const BriefingNewForm: Story = { name: 'Briefings · New briefing', decorators: [briefings('/briefings/new')] };
export const BriefingPage: Story = { name: 'Briefings · Briefing with past briefings', decorators: [briefings(`/briefings/${morningBriefing.id}`)] };
export const PastBriefing: Story = { name: 'Briefings · Past briefing', decorators: [briefings(`/briefings/${morningBriefing.id}/occurrences/occurrence-12`)] };

// ---------------------------------------------------------------- workflows

const fridayWrapUp: WorkflowDefinition = { id: 'workflow-friday', displayName: 'Friday wrap-up', status: 'active', latestRevisionId: 'revision-friday', version: 4, createdAt: ago(700), updatedAt: ago(5), retiredAt: null };
const workflowList: ReadonlyArray<WorkflowDefinition> = [
  fridayWrapUp,
  { id: 'workflow-shed', displayName: 'Garden shed shopping list', status: 'active', latestRevisionId: null, version: 1, createdAt: ago(90), updatedAt: ago(40), retiredAt: null },
  { id: 'workflow-birthday', displayName: 'Birthday nudge for Sam', status: 'retired', latestRevisionId: 'revision-birthday', version: 3, createdAt: ago(2000), updatedAt: ago(300), retiredAt: ago(300) },
];
const fridayRevision: WorkflowRevision = {
  id: 'revision-friday', workflowId: fridayWrapUp.id, revision: 2, displayName: fridayWrapUp.displayName, status: 'published', version: 1, publishedAt: ago(100), retiredAt: null,
  inputFields: [{ name: 'notes_for_this_week', valueType: 'bounded_text' }],
  steps: [
    { kind: 'agent_run', agentRevisionId: 'agent-revision-story', instructions: 'Write a short, friendly summary of my week from these notes.', input: { source: 'instance_input', field: 'notes_for_this_week' } },
    { kind: 'owner_approval' },
    { kind: 'owner_notification', content: { source: 'step_output', stepOrdinal: 1, field: 'output' } },
  ],
  limits: { maxSteps: 8, maxAgentRuns: 1, agentRunDeadlineSeconds: 300, approvalLifetimeSeconds: 604800, waitHorizonSeconds: 2592000 } as WorkflowRevision['limits'],
};
const runStep = (ordinal: number, kind: WorkflowStepState['kind'], status: WorkflowStepState['status'], patch: Partial<WorkflowStepState> = {}): WorkflowStepState => ({
  ordinal, kind, stepExecutionId: `execution-${ordinal}`, status, effectOutcome: status === 'completed' ? 'completed' : 'not_attempted', recoveryCapabilities: [], replayUsed: false, result: null,
  startedAt: status === 'pending' ? null : ago(1), settledAt: status === 'completed' ? ago(0.9) : null, ...patch,
});
const summary = { status: 'completed', output: 'This week: the shed plan is done, the library books are back, and Sam is coming on Saturday.' } as const;
const fridayRun = (id: string, status: WorkflowInstance['status'], steps: ReadonlyArray<WorkflowStepState>, patch: Partial<WorkflowInstance> = {}): WorkflowInstance => ({
  id, workflowId: fridayWrapUp.id, revisionId: fridayRevision.id, input: { notes_for_this_week: 'Shed plan finished. Books returned. Sam visits Saturday.' }, status,
  terminalOutcome: null, currentStepOrdinal: steps.find((item) => item.status !== 'completed')?.ordinal ?? null, steps, completedEffects: steps.filter((item) => item.status === 'completed').map((item) => ({ stepOrdinal: item.ordinal, stepKind: item.kind })),
  checkpoints: [], result: null, version: 3, admittedAt: ago(1), deadlineAt: at(160), updatedAt: ago(0.5), terminalAt: null, ...patch,
});
const runs: Record<string, WorkflowInstance> = {
  'run-running': fridayRun('run-running', 'running', [runStep(1, 'agent_run', 'running'), runStep(2, 'owner_approval', 'pending'), runStep(3, 'owner_notification', 'pending')]),
  'run-waiting': fridayRun('run-waiting', 'waiting_for_approval', [runStep(1, 'agent_run', 'completed', { result: summary }), runStep(2, 'owner_approval', 'waiting_for_approval'), runStep(3, 'owner_notification', 'pending')]),
  'run-failed': fridayRun('run-failed', 'terminal', [runStep(1, 'agent_run', 'failed', { effectOutcome: 'definitively_failed', settledAt: ago(0.8) }), runStep(2, 'owner_approval', 'canceled'), runStep(3, 'owner_notification', 'canceled')], { terminalOutcome: 'failed', terminalAt: ago(0.8) }),
};
const workflowAgents: AgentCollection = { items: [{ id: 'agent-story', status: 'active', version: 1, createdAt: ago(900), updatedAt: ago(900), currentRevision: { id: 'agent-revision-story', profileId: 'agent-story', revision: 3, displayName: 'Aura', purpose: 'Everyday help', instructions: '', personaRevisionId: 'persona-story', promptBundleRevisionId: 'prompt-story', modelPolicyRevisionId: 'model-story', createdAt: ago(900) } }] } as AgentCollection;

function workflowApi(items: ReadonlyArray<WorkflowDefinition>, mode: 'ok' | 'loading' | 'error' = 'ok'): WorkflowStudioApi {
  const find = (id: string): Promise<WorkflowDefinition> => { const item = items.find((entry) => entry.id === id); return item ? Promise.resolve(item) : notFound(); };
  const summaries = Object.values(runs).map((run) => ({
    id: run.id, workflowId: run.workflowId, revisionId: run.revisionId, status: run.status, terminalOutcome: run.terminalOutcome, currentStepOrdinal: run.currentStepOrdinal,
    completedEffects: run.completedEffects, version: run.version, admittedAt: run.admittedAt, deadlineAt: run.deadlineAt, updatedAt: run.updatedAt, terminalAt: run.terminalAt,
  }));
  const draft = (request: { readonly displayName: string; readonly inputFields: WorkflowRevision['inputFields']; readonly steps: WorkflowRevision['steps'] }, workflowId = 'workflow-new') => ({
    id: 'draft-story', workflowId, displayName: request.displayName, inputFields: request.inputFields, steps: request.steps, version: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  type Page = { readonly items: ReadonlyArray<WorkflowDefinition>; readonly nextCursor: string | null };
  return {
    establishSession: async () => undefined,
    listAgents: async () => workflowAgents,
    list: () => mode === 'loading' ? pending<Page>() : mode === 'error' ? unavailable() : Promise.resolve({ items, nextCursor: null }),
    get: find,
    createDraft: async (request) => draft(request),
    cloneDraft: async (workflowId) => draft(fridayRevision, workflowId),
    getDraft: async (workflowId) => draft(fridayRevision, workflowId),
    updateDraft: async (workflowId, _draftId, request) => ({ ...draft(request, workflowId), version: request.expectedVersion + 1 }),
    validateDraft: async (_workflowId, _draftId, expectedVersion) => ({ valid: true, issues: [], validatedVersion: expectedVersion }) as never,
    publishDraft: async () => fridayRevision,
    getRevision: async (workflowId) => workflowId === fridayWrapUp.id ? fridayRevision : { ...fridayRevision, id: `revision-${workflowId}`, workflowId },
    retireDefinition: async (workflowId) => ({ ...(await find(workflowId)), status: 'retired', retiredAt: new Date().toISOString(), version: 5 }),
    retireRevision: async () => ({ ...fridayRevision, status: 'retired', retiredAt: new Date().toISOString(), version: 2 }),
    listInstances: async (workflowId) => ({ items: workflowId === fridayWrapUp.id ? summaries : [], nextCursor: null }),
    startInstance: async () => runs['run-running'],
    getInstance: async (_workflowId, instanceId) => runs[instanceId] ?? notFound(),
    cancelInstance: async (_workflowId, instanceId) => ({ ...(runs[instanceId] ?? runs['run-running']), status: 'cancel_requested', version: 4 }),
    resolveInstance: async (_workflowId, instanceId) => runs[instanceId] ?? notFound(),
    delete: async (scope, workflowId, targetId) => ({ scope, workflowId, targetId, deleted: true, tombstoneRetained: true, deletedAt: new Date().toISOString() }) as never,
    // Live updates stay connected and quiet: nothing changes on its own in a story.
    stream: () => () => undefined,
  };
}
const workflows = (start: string, items: ReadonlyArray<WorkflowDefinition> = workflowList, mode?: 'ok' | 'loading' | 'error') => screen(start, [{ provide: WORKFLOW_STUDIO_API, useValue: workflowApi(items, mode) }]);

export const WorkflowsList: Story = { name: 'Workflows · List and templates', decorators: [workflows('/workflows')] };
export const WorkflowsEmpty: Story = { name: 'Workflows · Empty, templates first', decorators: [workflows('/workflows', [])] };
export const WorkflowsLoading: Story = { name: 'Workflows · Loading', decorators: [workflows('/workflows', workflowList, 'loading')] };
export const WorkflowsError: Story = { name: 'Workflows · Unavailable', decorators: [workflows('/workflows', workflowList, 'error')] };
export const WorkflowEditorBlank: Story = { name: 'Workflows · New workflow', decorators: [workflows('/workflows/new')] };
export const WorkflowEditorFromTemplate: Story = { name: 'Workflows · New from the Weekly summary template', decorators: [workflows('/workflows/new?template=weekly-summary')] };
export const WorkflowEditorSaved: Story = { name: 'Workflows · Saved workflow', decorators: [workflows(`/workflows/${fridayWrapUp.id}`)] };
export const WorkflowRunRunning: Story = { name: 'Workflows · Run, running', decorators: [workflows(`/workflows/${fridayWrapUp.id}/instances/run-running`)] };
export const WorkflowRunWaiting: Story = { name: 'Workflows · Run, waiting for your OK', decorators: [workflows(`/workflows/${fridayWrapUp.id}/instances/run-waiting`)] };
export const WorkflowRunFailed: Story = { name: 'Workflows · Run, failed', decorators: [workflows(`/workflows/${fridayWrapUp.id}/instances/run-failed`)] };
export const WorkflowNotFound: Story = { name: 'Workflows · Workflow not found', decorators: [workflows('/workflows/workflow-missing')] };
