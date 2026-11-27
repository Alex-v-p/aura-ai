import { AfterViewInit, Component, Input, ViewChild, signal, type EnvironmentProviders, type Provider } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applicationConfig, moduleMetadata } from '@storybook/angular';
import type { Decorator, Meta, StoryObj } from '@storybook/angular';
import type { MemoryDetail, MemoryRevision, MemoryScope, MemorySummary } from '@aura/aura-api-client';
import { AuraPreferencesService, ButtonComponent } from '@aura/shared/ui';
import {
  AgentHistoryCompareComponent,
  AgentHistoryComponent,
  AgentListCardComponent,
  AgentStore,
  AssistantPersonalityPickerComponent,
  BUILT_IN_AURA_AGENT_PROFILE_ID,
  type AgentProfile,
  type AgentRevision,
} from '@aura/aura/interaction/agents';
import {
  InMemoryPersonaApi,
  PERSONA_API,
  PersonaStore,
  PersonaTryItComponent,
  PersonaVersionsComponent,
  type PersonaDraft,
  type PersonaModelOption,
  type PersonaPreviewRequest,
  type PersonaPreviewResponse,
  type PersonaProfile,
  type PersonaStatus,
} from '@aura/aura/interaction/personas';
import {
  MEMORY_API,
  MemoryAddDialogComponent,
  MemoryDetailComponent,
  MemoryReviewBulkBarComponent,
  MemoryReviewBulkOutcomeComponent,
  MemorySavedRowComponent,
  MemoryStore,
  type MemoryApi,
} from '@aura/aura/knowledge/memory';

/*
 * Reusable pieces of the Assistants area (assistants, personalities, memory), with fake data.
 * Page-level stories live in agents-personas.stories.ts and memory-product.stories.ts.
 */

const meta: Meta = {
  title: 'Aura/Assistants/Components',
  parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj;

// ---------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------

type AnyProvider = Provider | EnvironmentProviders;

/** Fixed "technical details" preference so stories don't depend on what the browser saved. */
const prefs = (technical = false): Provider => ({
  provide: AuraPreferencesService,
  useValue: { showTechnicalDetails: signal(technical), setShowTechnicalDetails: () => undefined },
});

const app = (providers: ReadonlyArray<AnyProvider> = [], technical = false): Decorator =>
  applicationConfig({ providers: [provideRouter([]), prefs(technical), ...providers] });

const frame = (body: string, width = '720px') =>
  `<div style="background: var(--canvas); color: var(--text); min-height: 100vh; padding: 24px; box-sizing: border-box"><div style="max-width: ${width}; display: grid; gap: 24px">${body}</div></div>`;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const never = <T>() => new Promise<T>(() => undefined);
const failure = (status: number, message = 'Request failed') => Object.assign(new Error(message), { status });

const LONG_PURPOSE =
  'Keeps track of everything in and around the house: the monthly bills, the boiler service, the gutter cleaning in autumn, ' +
  'quotes from builders for the loft, the bin collection days, and reminders to read the meters before every new quarter starts.';
const LONG_NAME = 'Household paperwork, repairs and everything-else-in-the-house organiser';

// ---------------------------------------------------------------------------------------------
// Assistant data
// ---------------------------------------------------------------------------------------------

function agentRevision(profileId: string, displayName: string, n: number, patch: Partial<AgentRevision> = {}): AgentRevision {
  return {
    profileId, revisionId: `${profileId}-r${n}`, revision: n, displayName, status: 'active',
    purpose: 'Keeps track of the house: bills and repairs.', behavioralInstructions: 'Help me run the house.',
    personaRevisionId: 'calm-r1', promptBundleRevisionId: `prompt-${n}`, modelPolicyRevisionId: 'model-policy-default',
    memoryPolicyRevisionId: 'memory-policy-r1', toolPolicyRevisionId: 'tool-policy-r1',
    createdAt: new Date(Date.UTC(2026, 8, 1 + n * 3, 9, 30)).toISOString(), ...patch,
  };
}

function agentProfile(id: string, displayName: string, revisions: ReadonlyArray<AgentRevision>, status: AgentProfile['status'] = 'active'): AgentProfile {
  return { id, displayName, status, version: revisions.length, currentRevisionId: revisions.at(-1)?.revisionId ?? '', revisions };
}

const homeHelperRevisions = [
  agentRevision('home-helper', 'Home helper', 1),
  agentRevision('home-helper', 'Home helper', 2, { behavioralInstructions: 'Help me run the house. Book repairs under a limit of 200 euros.' }),
  agentRevision('home-helper', 'Home helper', 3, {
    behavioralInstructions: 'Help me run the house. Book repairs under a limit of 200 euros. Ask before anything bigger.',
    purpose: 'Keeps track of the house: bills, repairs and the garden.', personaRevisionId: 'cheerful-r1',
  }),
];
const homeHelper = agentProfile('home-helper', 'Home helper', homeHelperRevisions);
const moneyCheck = agentProfile('money-check', 'Money check', [
  agentRevision('money-check', 'Money check', 1, { purpose: 'Looks over spending each month and points out anything unusual.', personaRevisionId: 'straight-r1' }),
], 'disabled');
const gardenPlanner = agentProfile('garden-planner', LONG_NAME, [
  agentRevision('garden-planner', LONG_NAME, 1, { purpose: LONG_PURPOSE }),
  agentRevision('garden-planner', LONG_NAME, 2, { purpose: LONG_PURPOSE }),
]);
const builtInAura = agentProfile(BUILT_IN_AURA_AGENT_PROFILE_ID, 'Aura', [
  agentRevision(BUILT_IN_AURA_AGENT_PROFILE_ID, 'Aura', 1, { purpose: 'Your everyday helper for chats, plans and quick questions.' }),
]);
const manyVersions = agentProfile('garden', 'Garden planner', Array.from({ length: 60 }, (_, index) =>
  agentRevision('garden', 'Garden planner', index + 1, {
    purpose: 'Plans what to sow and when, and keeps a watering rota.',
    behavioralInstructions: `Plan the garden by season. Revision note ${index + 1}.`,
  })));
const longHistory = agentProfile('long-history', 'Home helper', [
  agentRevision('long-history', 'Home helper', 1, { purpose: LONG_PURPOSE, behavioralInstructions: `${LONG_PURPOSE} Always say which bill is due first.` }),
  agentRevision('long-history', 'Home helper', 2, {
    purpose: LONG_PURPOSE,
    behavioralInstructions: `${LONG_PURPOSE} Always say which bill is due first, and how much it is compared with last year. Never pay anything without asking me.`,
  }),
]);

const personaNames = { 'calm-r1': 'Calm and practical', 'cheerful-r1': 'Cheerful coach', 'straight-r1': 'Straight talker' };

/** Only the AgentStore members the memory components read. */
const fakeAgentStore = (agents: ReadonlyArray<AgentProfile> = [homeHelper, gardenPlanner], loading = false) => ({
  provide: AgentStore,
  useValue: {
    agents: signal(agents), activeAgents: signal(agents.filter((agent) => agent.status === 'active')),
    loading: signal(loading), loadFailed: signal(false), notice: signal(null), load: async () => undefined,
  },
});

// ---------------------------------------------------------------------------------------------
// Personality data and a configurable fake API (drives the real PersonaStore)
// ---------------------------------------------------------------------------------------------

function personaProfile(id: string, displayName: string, steps: ReadonlyArray<{ description: string; instructions: string }>, status: PersonaStatus = 'active'): PersonaProfile {
  const revisions = steps.map((step, index) => ({
    id: `${id}-r${index + 1}`, profileId: id, revision: index + 1, displayName, description: step.description,
    behavioralInstructions: step.instructions, status, createdAt: new Date(Date.UTC(2026, 9, 2 + index * 4, 10)).toISOString(),
  }));
  return {
    id, displayName, status, version: revisions.length, currentRevisionId: revisions.at(-1)?.id ?? '', revisions,
    assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false,
  };
}

const calm = personaProfile('calm', 'Calm and practical', [
  { description: 'Speaks calmly. Keeps answers short.', instructions: 'Speak calmly. Keep answers short.' },
  { description: 'Speaks calmly and plainly. Suggests one next step.', instructions: 'Speak calmly and plainly. Keep answers short and suggest one next step.' },
  { description: 'Speaks calmly and plainly. Suggests one next step.', instructions: 'Speak calmly and plainly. Keep answers short and suggest one next step. Use everyday words, no jargon.' },
]);
const cheerful = personaProfile('cheerful', 'Cheerful coach', [{ description: 'Upbeat and encouraging. Celebrates small wins.', instructions: 'Be upbeat. Celebrate small wins.' }]);
const straight = personaProfile('straight', 'Straight talker', [{ description: 'Gets to the point. No small talk.', instructions: 'Answer in one or two sentences.' }]);
const bedtime = personaProfile('bedtime', 'Bedtime storyteller', [{ description: 'Slow, gentle and a little dreamy.', instructions: 'Talk slowly and gently.' }], 'disabled');
const wordy = personaProfile('wordy', 'Very patient explainer who walks through every single step twice', [{
  description: 'Explains everything step by step, checks you are following after each step, and repeats the important parts in other words before moving on to the next thing.',
  instructions: 'Go step by step.',
}]);
const manyPersonaVersions = personaProfile('many', 'Calm and practical', Array.from({ length: 60 }, (_, index) => ({
  description: 'Speaks calmly.', instructions: `Speak calmly. Keep answers short. Tweak ${index + 1}.`,
})));
const longPersona = personaProfile('long', 'Calm and practical', [
  { description: LONG_PURPOSE, instructions: `${LONG_PURPOSE} Speak calmly and plainly.` },
  { description: LONG_PURPOSE, instructions: `${LONG_PURPOSE} Speak calmly and plainly, use short sentences, and end with one clear next step the person can take today.` },
]);

const SAMPLE_REPLY = 'Start with the things you use every day: your phone charger, keys and a change of clothes. The rest can wait for tomorrow.';
const LONG_REPLY = Array.from({ length: 8 }, () =>
  'First, make a list of every room and what has to go in it. Then pack one room at a time, starting with the one you use least, and label each box on two sides so you can read it when they are stacked.').join('\n\n');

interface PersonaStoryOptions {
  readonly personas?: ReadonlyArray<PersonaProfile>;
  readonly list?: 'ok' | 'pending' | 'fail';
  readonly models?: ReadonlyArray<PersonaModelOption> | 'pending' | 'fail';
  readonly preview?: 'reply' | 'pending' | 'fail';
  readonly reply?: string;
}

class StoryPersonaApi extends InMemoryPersonaApi {
  constructor(private readonly story: PersonaStoryOptions) { super(); }

  override listPersonas(): Promise<ReadonlyArray<PersonaProfile>> {
    if (this.story.list === 'pending') return never();
    if (this.story.list === 'fail') return Promise.reject(failure(503, 'Service unavailable'));
    return Promise.resolve(this.story.personas ?? [calm, cheerful, straight, bedtime]);
  }

  override getPersona(id: string): Promise<PersonaProfile> {
    const found = (this.story.personas ?? [calm, cheerful, straight, bedtime]).find((item) => item.id === id);
    return found ? Promise.resolve(found) : Promise.reject(failure(404, 'Persona not found.'));
  }

  override listModels(): Promise<ReadonlyArray<PersonaModelOption>> {
    const models = this.story.models ?? [{ id: 'everyday', displayName: 'Everyday model' }, { id: 'careful', displayName: 'Most careful model' }];
    if (models === 'pending') return never();
    if (models === 'fail') return Promise.reject(failure(503, 'Service unavailable'));
    return Promise.resolve(models);
  }

  override async preview(request: PersonaPreviewRequest): Promise<PersonaPreviewResponse> {
    if (this.story.preview === 'pending') return never();
    await wait(300);
    if (this.story.preview === 'fail') throw failure(503, 'Service unavailable');
    return { modelId: request.modelId, content: this.story.reply ?? SAMPLE_REPLY };
  }
}

const personaProviders = (options: PersonaStoryOptions = {}): AnyProvider[] => [
  { provide: PERSONA_API, useFactory: () => new StoryPersonaApi(options) },
  { provide: PersonaStore, useClass: PersonaStore },
];

// ---------------------------------------------------------------------------------------------
// Assistant card
// ---------------------------------------------------------------------------------------------

const cardGrid = (cards: string) =>
  frame(`<div style="display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr))">${cards}</div>`, '960px');

const cardStory = (technical: boolean): Story => ({
  decorators: [moduleMetadata({ imports: [AgentListCardComponent] }), app([], technical)],
  render: () => ({
    props: { homeHelper, moneyCheck, gardenPlanner, builtInAura },
    template: cardGrid(`
      <aura-agent-list-card [agent]="builtInAura" personality="Calm and practical" />
      <aura-agent-list-card [agent]="homeHelper" personality="Cheerful coach" />
      <aura-agent-list-card [agent]="moneyCheck" personality="Straight talker" />
      <aura-agent-list-card [agent]="gardenPlanner" />
    `),
  }),
});

export const CardDefault: Story = { name: 'Assistant card · on, off, built-in, no personality', ...cardStory(false) };
export const CardTechnical: Story = { name: 'Assistant card · technical details on', ...cardStory(true) };
export const CardLongContent: Story = {
  name: 'Assistant card · long name and purpose',
  decorators: [moduleMetadata({ imports: [AgentListCardComponent] }), app()],
  render: () => ({
    props: { gardenPlanner },
    template: cardGrid(`<aura-agent-list-card [agent]="gardenPlanner" [personality]="'Very patient explainer who walks through every single step twice'" />`),
  }),
};

// ---------------------------------------------------------------------------------------------
// Personality picker (real PersonaStore over a fake API)
// ---------------------------------------------------------------------------------------------

const pickerStory = (name: string, options: PersonaStoryOptions, args: { value?: string; error?: string; disabled?: boolean } = {}): Story => ({
  name: `Personality picker · ${name}`,
  decorators: [moduleMetadata({ imports: [AssistantPersonalityPickerComponent] }), app(personaProviders(options))],
  args: { value: '', error: '', disabled: false, ...args },
  render: (storyArgs) => ({
    props: storyArgs,
    template: frame(`<aura-assistant-personality-picker [value]="value" [error]="error" [disabled]="disabled" returnTo="/agents/new" (valueChange)="value = $event" />`, '480px'),
  }),
});

export const PickerPicked = pickerStory('picked', {}, { value: calm.currentRevisionId });
export const PickerNothingPicked = pickerStory('nothing picked', {});
export const PickerOlderVersion = pickerStory('older version pinned', {}, { value: 'calm-r1' });
export const PickerTurnedOff = pickerStory('picked one is turned off', {}, { value: bedtime.currentRevisionId });
export const PickerRequired = pickerStory('required error', {}, { error: 'Pick a personality to continue.' });
export const PickerDisabled = pickerStory('disabled', {}, { value: calm.currentRevisionId, disabled: true });
export const PickerLoading = pickerStory('loading', { list: 'pending' });
export const PickerError = pickerStory("couldn't load", { list: 'fail' });
export const PickerEmpty = pickerStory('no personalities yet', { personas: [] });
export const PickerLongContent = pickerStory('long name and preview', { personas: [wordy, calm] }, { value: wordy.currentRevisionId });

// ---------------------------------------------------------------------------------------------
// Assistant history and Compare versions
// ---------------------------------------------------------------------------------------------

const historyStory = (name: string, args: { agent: AgentProfile | null; loading?: boolean; error?: string | null }, technical = false): Story => ({
  name: `Assistant history · ${name}`,
  decorators: [moduleMetadata({ imports: [AgentHistoryComponent] }), app([], technical)],
  render: () => ({
    props: { loading: false, error: null, personaNames, ...args },
    template: frame(`<aura-agent-history [agent]="agent" [loading]="loading" [error]="error" [personaNames]="personaNames" />`, '880px'),
  }),
});

export const HistoryDefault = historyStory('three versions', { agent: homeHelper });
export const HistoryTechnical = historyStory('technical details on', { agent: homeHelper }, true);
export const HistorySingle = historyStory('only one version', { agent: moneyCheck });
export const HistoryLoading = historyStory('loading', { agent: homeHelper, loading: true });
export const HistoryError = historyStory("couldn't load", { agent: homeHelper, error: "Aura can't reach its server right now. Nothing was lost." });
export const HistoryMany = historyStory('60 versions (load more)', { agent: manyVersions });
export const HistoryLongContent = historyStory('long purpose', { agent: longHistory });

const newestFirst = (agent: AgentProfile) => [...agent.revisions].sort((a, b) => b.revision - a.revision);

const compareStory = (name: string, agent: AgentProfile, fromId: string, toId: string): Story => ({
  name: `Compare versions · ${name}`,
  decorators: [moduleMetadata({ imports: [AgentHistoryCompareComponent] }), app()],
  render: () => ({
    props: { revisions: newestFirst(agent), currentRevisionId: agent.currentRevisionId, fromId, toId },
    template: frame(`<aura-agent-history-compare [revisions]="revisions" [currentRevisionId]="currentRevisionId" [fromId]="fromId" (fromIdChange)="fromId = $event" [toId]="toId" (toIdChange)="toId = $event" />`, '880px'),
  }),
});

export const CompareChanged = compareStory('instructions changed', homeHelper, 'home-helper-r1', 'home-helper-r3');
export const CompareSameText = compareStory('same instructions, other fields changed', homeHelper, 'home-helper-r2', 'home-helper-r3');
export const CompareSameVersion = compareStory('same version picked twice', homeHelper, 'home-helper-r3', 'home-helper-r3');
export const CompareNothingPicked = compareStory('nothing picked yet', homeHelper, '', 'home-helper-r3');
export const CompareLongContent = compareStory('long instructions', longHistory, 'long-history-r1', 'long-history-r2');

// ---------------------------------------------------------------------------------------------
// Personality "Try it" (real PersonaStore over a fake API)
// ---------------------------------------------------------------------------------------------

const draft: PersonaDraft = { displayName: 'Calm and practical', description: 'Speaks calmly.', behavioralInstructions: 'Speak calmly and plainly. Keep answers short.' };

/** Types a test message and presses Try once the models are in, to show the states after a run. */
@Component({
  selector: 'aura-story-try-it-run',
  standalone: true,
  imports: [PersonaTryItComponent],
  template: '<aura-persona-try-it [draft]="draft" [headingLevel]="2" />',
})
class TryItRunStoryComponent implements AfterViewInit {
  @Input() draft: PersonaDraft = { displayName: '', description: '', behavioralInstructions: '' };
  @Input() prompt = '';
  @ViewChild(PersonaTryItComponent) private tryIt?: PersonaTryItComponent;

  ngAfterViewInit(): void { void this.start(); }

  private async start(): Promise<void> {
    for (let attempt = 0; attempt < 40 && (!this.tryIt || this.tryIt.modelsLoading()); attempt += 1) await wait(25);
    this.tryIt?.setPrompt(this.prompt);
    await this.tryIt?.run();
  }
}

const tryItStory = (name: string, options: PersonaStoryOptions, args: { disabled?: boolean; optional?: boolean } = {}): Story => ({
  name: `Try it · ${name}`,
  decorators: [moduleMetadata({ imports: [PersonaTryItComponent] }), app(personaProviders(options))],
  render: () => ({
    props: { draft, disabled: false, optional: false, ...args },
    template: frame('<aura-persona-try-it [draft]="draft" [disabled]="disabled" [optional]="optional" [headingLevel]="2" />', '560px'),
  }),
});

const tryItRunStory = (name: string, options: PersonaStoryOptions): Story => ({
  name: `Try it · ${name}`,
  decorators: [moduleMetadata({ imports: [TryItRunStoryComponent] }), app(personaProviders(options))],
  render: () => ({
    props: { draft, prompt: 'What should I pack first when I move house?' },
    template: frame('<aura-story-try-it-run [draft]="draft" [prompt]="prompt" />', '560px'),
  }),
});

export const TryItReady = tryItStory('ready', {});
export const TryItOptional = tryItStory('optional, on New personality', {}, { optional: true });
export const TryItReply = tryItRunStory('sample reply', { preview: 'reply' });
export const TryItWriting = tryItRunStory('writing a sample', { preview: 'pending' });
export const TryItFailed = tryItRunStory("couldn't write a sample", { preview: 'fail' });
export const TryItLongReply = tryItRunStory('long reply', { preview: 'reply', reply: LONG_REPLY });
export const TryItTurnedOff = tryItStory('personality turned off', {}, { disabled: true });
export const TryItModelsLoading = tryItStory('models loading', { models: 'pending' });
export const TryItNoModels = tryItStory('no models for previews', { models: [] });
export const TryItModelsError = tryItStory("models couldn't load", { models: 'fail' });

// ---------------------------------------------------------------------------------------------
// Personality history
// ---------------------------------------------------------------------------------------------

/** Opens Compare versions straight away, to show the dialog. */
@Component({
  selector: 'aura-story-persona-compare',
  standalone: true,
  imports: [PersonaVersionsComponent],
  template: '<aura-persona-versions [persona]="persona" />',
})
class PersonaCompareStoryComponent implements AfterViewInit {
  @Input() persona: PersonaProfile | null = null;
  @ViewChild(PersonaVersionsComponent) private versions?: PersonaVersionsComponent;
  ngAfterViewInit(): void { setTimeout(() => this.versions?.openCompare()); }
}

const versionsStory = (name: string, args: { persona: PersonaProfile | null; loading?: boolean; error?: string | null }, technical = false): Story => ({
  name: `Personality history · ${name}`,
  decorators: [moduleMetadata({ imports: [PersonaVersionsComponent] }), app([], technical)],
  render: () => ({
    props: { loading: false, error: null, ...args },
    template: frame('<aura-persona-versions [persona]="persona" [loading]="loading" [error]="error" [headingLevel]="2" />', '640px'),
  }),
});

export const VersionsDefault = versionsStory('three versions', { persona: calm });
export const VersionsTechnical = versionsStory('technical details on', { persona: calm }, true);
export const VersionsSingle = versionsStory('only one version', { persona: cheerful });
export const VersionsLoading = versionsStory('loading', { persona: null, loading: true });
export const VersionsError = versionsStory("couldn't load", { persona: null, error: 'Service unavailable' });
export const VersionsMany = versionsStory('60 versions (load more)', { persona: manyPersonaVersions });
export const VersionsLongContent = versionsStory('long wording', { persona: longPersona });
export const VersionsCompare: Story = {
  name: 'Personality history · compare dialog open',
  decorators: [moduleMetadata({ imports: [PersonaCompareStoryComponent] }), app()],
  render: () => ({ props: { persona: calm }, template: frame('<aura-story-persona-compare [persona]="persona" />', '640px') }),
};

// ---------------------------------------------------------------------------------------------
// Memory data
// ---------------------------------------------------------------------------------------------

const MEMORY_DATE = '2026-11-20T09:00:00Z';

function memoryRevision(memoryId: string, content: string, patch: Partial<MemoryRevision> = {}): MemoryRevision {
  return {
    id: `${memoryId}-r1`, memoryId, revision: 1, kind: 'preference', content, correctionReason: null, confidence: 0.9, importance: 0.6,
    halfLifeDays: 90, observedAt: null, validFrom: null, validTo: null, createdAt: '2026-11-12T09:00:00Z', ...patch,
  };
}

function memorySummary(id: string, content: string, patch: Partial<MemorySummary> = {}): MemorySummary {
  return {
    id, scope: { type: 'user' }, status: 'active', pinned: false, version: 1, currentRevision: memoryRevision(id, content),
    reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: '2026-11-12T09:00:00Z', updatedAt: MEMORY_DATE, ...patch,
  };
}

const homeScope: MemoryScope = { type: 'agent', agentProfileId: homeHelper.id };
const LONG_MEMORY = 'The family likes to keep Sunday mornings quiet: no calls before eleven, a slow breakfast, a walk in the park if it is dry, ' +
  'and the weekly food shop is done on Saturday afternoon instead so that nothing needs planning on Sunday. Grandparents visit every second Sunday after lunch.';

const savedRows = [
  { memory: memorySummary('trains', 'Prefers trains over short flights.'), agentName: null },
  { memory: memorySummary('bins', 'Bins go out on Tuesday evening.', { scope: homeScope, pinned: true }), agentName: 'Home helper' },
  { memory: memorySummary('budget', 'Monthly grocery budget is 450 euros.', { status: 'disabled', scope: { type: 'agent', agentProfileId: moneyCheck.id } }), agentName: 'Money check' },
  { memory: memorySummary('tomatoes', 'Tomatoes did best in the south bed last summer.', { status: 'disputed' }), agentName: null },
  { memory: memorySummary('allotment', 'Had an allotment until 2024.', { status: 'archived', archivedAt: MEMORY_DATE }), agentName: null },
  { memory: memorySummary('dentist', 'Dentist check-ups are every six months.', { status: 'dormant' }), agentName: null },
];

// ---------------------------------------------------------------------------------------------
// Saved memory row
// ---------------------------------------------------------------------------------------------

const rowList = `
  <div style="background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); overflow: hidden">
    @for (row of rows; track row.memory.id) {
      <aura-memory-saved-row [memory]="row.memory" [agentName]="row.agentName" [busy]="row.busy ?? false" />
    }
  </div>`;

const rowStory = (name: string, rows: ReadonlyArray<{ memory: MemorySummary; agentName: string | null; busy?: boolean }>): Story => ({
  name: `Saved memory row · ${name}`,
  decorators: [moduleMetadata({ imports: [MemorySavedRowComponent] }), app()],
  render: () => ({ props: { rows }, template: frame(rowList, '880px') }),
});

export const RowStates = rowStory('shared, one assistant, pinned, off, disputed, archived, dormant', savedRows);
export const RowUnknownAssistant = rowStory('assistant name unknown', [{ memory: memorySummary('bins', 'Bins go out on Tuesday evening.', { scope: homeScope }), agentName: null }]);
export const RowBusy = rowStory('busy (action running)', [{ memory: memorySummary('trains', 'Prefers trains over short flights.', { pinned: true }), agentName: null, busy: true }]);
export const RowLongContent = rowStory('long text', [
  { memory: memorySummary('sunday', LONG_MEMORY, { pinned: true, status: 'disputed', scope: homeScope }), agentName: LONG_NAME },
]);

// ---------------------------------------------------------------------------------------------
// Memory review: bulk selection bar and outcome
// ---------------------------------------------------------------------------------------------

const bulkStory = (name: string, args: { count?: number; progress?: unknown; outcome?: unknown }): Story => ({
  name: `Review bulk bar · ${name}`,
  decorators: [moduleMetadata({ imports: [MemoryReviewBulkBarComponent, MemoryReviewBulkOutcomeComponent] }), app()],
  render: () => ({
    props: { count: 0, progress: null, outcome: null, ...args },
    template: frame(`
      <aura-memory-review-bulk-bar [count]="count" [progress]="progress" (clear)="count = 0" />
      <aura-memory-review-bulk-outcome [outcome]="outcome" (dismiss)="outcome = null" />
      @if (!count && !progress && !outcome) { <p style="color: var(--text-muted); margin: 0">Nothing is selected, so the bar is hidden.</p> }
    `, '880px'),
  }),
});

export const BulkSelected = bulkStory('3 selected', { count: 3 });
export const BulkNothingSelected = bulkStory('nothing selected', {});
export const BulkKeeping = bulkStory('keeping, in progress', { progress: { decision: 'keep', done: 2, total: 6 } });
export const BulkRemoving = bulkStory('removing, in progress', { progress: { decision: 'reject', done: 0, total: 12 } });
export const BulkPartial = bulkStory('partial result', {
  count: 2,
  outcome: {
    decision: 'keep', attempted: 5, succeeded: ['s1', 's2', 's3'], stopped: false, authStatus: null,
    failed: [
      { id: 'f1', text: 'Bins go out on Tuesday evening.', message: 'This suggestion changed elsewhere.' },
      { id: 'f2', text: 'Prefers trains over short flights.', message: "Aura can't reach its server right now." },
    ],
    skipped: [{ id: 'k1', text: 'Grocery budget', why: 'It needs more detail before it can be kept.' }],
  },
});
export const BulkStopped = bulkStory('stopped before the end', {
  count: 4,
  outcome: { decision: 'reject', attempted: 2, succeeded: ['s1', 's2'], failed: [], skipped: [], stopped: true, authStatus: null },
});
export const BulkLongContent = bulkStory('long text in the result', {
  count: 1,
  outcome: {
    decision: 'keep', attempted: 1, succeeded: [], stopped: false, authStatus: null, skipped: [],
    failed: [{ id: 'f1', text: LONG_MEMORY, message: 'Memory service is temporarily unavailable. Try again in a moment.' }],
  },
});

// ---------------------------------------------------------------------------------------------
// Add memory dialog (fake MemoryStore and AgentStore)
// ---------------------------------------------------------------------------------------------

type CreateOutcome = 'idle' | 'pending' | 'confirmed' | 'failed' | 'unconfirmed';

function addMemoryStore(outcome: CreateOutcome = 'idle', notice: string | null = null) {
  const store = {
    createOutcome: signal<CreateOutcome>(outcome),
    notice: signal<string | null>(notice),
    saving: signal(false),
    resetEpoch: signal(0),
    selected: signal<MemoryDetail | null>(null),
    cancelCreateDraft: () => undefined,
    setPinned: async () => true,
    create: async (input: { content: string; scope: MemoryScope }) => {
      await wait(500);
      store.createOutcome.set('confirmed');
      store.selected.set({ ...memorySummary('new-memory', input.content, { scope: input.scope }), revisions: [], provenance: [], embeddingGenerations: [], embeddings: [], relations: [] });
      return true;
    },
  };
  return store;
}

/** Fills the text box after the dialog opens, to show the character counter near the limit. */
@Component({
  selector: 'aura-story-memory-add-long',
  standalone: true,
  imports: [MemoryAddDialogComponent],
  template: '<aura-memory-add-dialog [open]="true" />',
})
class MemoryAddLongStoryComponent implements AfterViewInit {
  @ViewChild(MemoryAddDialogComponent) private dialog?: MemoryAddDialogComponent;
  ngAfterViewInit(): void { setTimeout(() => this.dialog?.patch({ content: `${LONG_MEMORY} `.repeat(200).slice(0, 31_500) })); }
}

const addStory = (name: string, store: ReturnType<typeof addMemoryStore>, agents: ReadonlyArray<AgentProfile> = [homeHelper, gardenPlanner], agentsLoading = false): Story => ({
  name: `Add memory · ${name}`,
  decorators: [
    moduleMetadata({ imports: [MemoryAddDialogComponent, ButtonComponent] }),
    app([{ provide: MemoryStore, useValue: store }, fakeAgentStore(agents, agentsLoading)]),
  ],
  render: () => ({
    props: { open: true },
    template: frame('<button auraButton type="button" icon="plus" (click)="open = true">Add memory</button><aura-memory-add-dialog [open]="open" (closed)="open = false" />'),
  }),
});

export const AddDefault = addStory('open', addMemoryStore());
export const AddNoAssistants = addStory('no turned-on assistant', addMemoryStore(), []);
export const AddAssistantsLoading = addStory('assistants loading', addMemoryStore(), [], true);
export const AddUnconfirmed = addStory('not sure it was saved', addMemoryStore('unconfirmed', 'We could not confirm whether the memory was created.'));
export const AddFailed = addStory("couldn't save", addMemoryStore('failed', 'We could not save that memory. Your draft is still here.'));
export const AddSessionEnded = addStory('session ended', addMemoryStore('idle', 'Your session has expired. Sign in again to view memory.'));
export const AddForbidden = addStory('not allowed', addMemoryStore('idle', 'You do not have permission to view this memory.'));
export const AddLongContent: Story = {
  name: 'Add memory · long text near the limit',
  decorators: [moduleMetadata({ imports: [MemoryAddLongStoryComponent] }), app([{ provide: MemoryStore, useValue: addMemoryStore() }, fakeAgentStore()])],
  render: () => ({ template: frame('<aura-story-memory-add-long />') }),
};

// ---------------------------------------------------------------------------------------------
// Memory detail (real MemoryStore over a fake MEMORY_API)
// ---------------------------------------------------------------------------------------------

type DetailMode = 'ready' | 'pending' | 'error' | 'missing' | 'session';

function memoryDetail(id: string, content: string, patch: Partial<MemoryDetail> = {}): MemoryDetail {
  const summary = memorySummary(id, content, patch);
  return {
    ...summary, revisions: [summary.currentRevision], embeddingGenerations: [], embeddings: [], relations: [],
    provenance: [{ id: `${id}-p1`, memoryRevisionId: summary.currentRevision.id, type: 'manual', sourceId: null, sourceContentDigest: null, evidence: null, observedAt: null, createdAt: summary.createdAt }],
    ...patch,
  };
}

const correctedRevisions = [
  memoryRevision('bins', 'Bins go out on Monday evening.', { id: 'bins-r1', revision: 1, createdAt: '2026-10-01T09:00:00Z' }),
  memoryRevision('bins', 'Bins go out on Tuesday evening.', { id: 'bins-r2', revision: 2, correctionReason: 'The collection day changed in November.', createdAt: MEMORY_DATE }),
];

function memoryApi(mode: DetailMode, initial: MemoryDetail | null): Partial<MemoryApi> {
  let record = initial;
  const bump = (change: Partial<MemoryDetail>): MemoryDetail => {
    if (!record) throw failure(404);
    record = { ...record, ...change, version: record.version + 1, updatedAt: new Date().toISOString() };
    return record;
  };
  return {
    listMemories: async () => ({ items: [], nextCursor: null }),
    getMemory: async (id: string) => {
      if (mode === 'pending') return never();
      await wait(200);
      if (mode === 'error') throw failure(500, 'Server error');
      if (mode === 'session') throw failure(401, 'Unauthorized');
      if (mode === 'missing' || !record || record.id !== id) throw failure(404, 'Not found');
      return record;
    },
    correctMemory: async (_id, _scope, input) => {
      const current = record?.revisions ?? [];
      const revision = memoryRevision(record?.id ?? '', input.content, { id: `r${current.length + 1}`, revision: current.length + 1, correctionReason: input.reason, createdAt: new Date().toISOString() });
      return bump({ currentRevision: revision, revisions: [...current, revision] });
    },
    updateStatus: async (_id, status) => bump({ status }),
    updatePin: async (_id, pinned) => bump({ pinned }),
    purge: async (id) => ({ memoryId: id, auditId: 'audit-story', purgedAt: new Date().toISOString() }),
  };
}

const detailStory = (name: string, mode: DetailMode, record: MemoryDetail | null, memoryId = record?.id ?? 'memory-gone'): Story => ({
  name: `Memory detail · ${name}`,
  decorators: [
    moduleMetadata({ imports: [MemoryDetailComponent] }),
    app([
      { provide: MEMORY_API, useValue: memoryApi(mode, record) as MemoryApi },
      { provide: MemoryStore, useClass: MemoryStore },
      fakeAgentStore([homeHelper, moneyCheck, gardenPlanner]),
    ]),
  ],
  render: () => ({
    props: { memoryId, scope: record?.scope },
    template: frame(`<div style="background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); padding: 24px"><aura-memory-detail [memoryId]="memoryId" [scope]="scope" /></div>`, '560px'),
  }),
});

export const DetailShared = detailStory('shared with all assistants', 'ready', memoryDetail('trains', 'Prefers trains over short flights.'));
export const DetailCorrected = detailStory('one assistant, pinned, corrected once', 'ready', memoryDetail('bins', 'Bins go out on Tuesday evening.', {
  scope: homeScope, pinned: true, version: 3, currentRevision: correctedRevisions[1], revisions: correctedRevisions,
}));
export const DetailTurnedOff = detailStory('turned off', 'ready', memoryDetail('budget', 'Monthly grocery budget is 450 euros.', { status: 'disabled', scope: { type: 'agent', agentProfileId: moneyCheck.id } }));
export const DetailArchived = detailStory('archived', 'ready', memoryDetail('allotment', 'Had an allotment until 2024.', { status: 'archived', archivedAt: MEMORY_DATE }));
export const DetailDisputed = detailStory('disputed', 'ready', memoryDetail('tomatoes', 'Tomatoes did best in the south bed last summer.', { status: 'disputed' }));
export const DetailNothingSelected = detailStory('nothing selected', 'ready', null, '');
export const DetailLoading = detailStory('loading', 'pending', memoryDetail('trains', 'Prefers trains over short flights.'));
export const DetailError = detailStory("couldn't load", 'error', memoryDetail('trains', 'Prefers trains over short flights.'));
export const DetailNotFound = detailStory('not found', 'missing', null);
export const DetailSessionEnded = detailStory('session ended', 'session', memoryDetail('trains', 'Prefers trains over short flights.'));
export const DetailLongContent = detailStory('long text', 'ready', memoryDetail('sunday', LONG_MEMORY, { scope: homeScope, pinned: true }));
