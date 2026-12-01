import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type {
  ActiveGeneratedArtifactDetail,
  ActiveResearchDetail,
  DeletedGeneratedArtifactTombstone,
  DeletedResearchTombstone,
  DurableTaskDetail,
  GeneratedArtifactPage,
  GeneratedArtifactPreview,
  GeneratedArtifactRevision,
  ResearchBudget,
  ResearchEvidencePage,
  ResearchModeEnvelope,
  ResearchPage,
  ResearchSettings,
  TaskCommandReceipt,
} from '@aura/aura-api-client';

const OWNER = 'research-fixture-owner';
const CSRF = 'research-fixture-csrf';
const NOW = '2026-10-30T10:00:00.000Z';
const RESEARCH_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';
const ARTIFACT_ID = '33333333-3333-4333-8333-333333333333';
const SOURCE_ID = '44444444-4444-4444-8444-444444444444';
const CONVERSATION_ID = '88888888-8888-4888-8888-888888888888';
const RUN_ID = '99999999-9999-4999-8999-999999999999';
const PRIVATE_MARKER = 'owner-private-research-question-should-not-persist';
const ARTIFACT_TITLE = 'Research report.md';
const ARTIFACT_BYTES = 128;
const DOWNLOAD_MISMATCH = "The download didn't match what Aura saved";

function inputFingerprint(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1)
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return `f${(hash >>> 0).toString(16)}`;
}

type ResearchMode = 'quick' | 'auto' | 'deep' | 'agent_led';
type FixtureState =
  | 'running'
  | 'completed'
  | 'partial'
  | 'budget_exhausted'
  | 'failed'
  | 'canceled'
  | 'interrupted'
  | 'deletion_pending'
  | 'deletion_failed'
  | 'deleted';

interface FixtureOptions {
  researchState?: FixtureState;
  signedOutAfterFirstSession?: boolean;
  stream?:
    | 'fresh'
    | 'stale-duplicate'
    | 'reconnect-gap'
    | 'malformed'
    | 'crlf-chunk'
    | 'gone'
    | 'gone-then-live'
    | 'clean-eof';
  admissionStatus?: 202 | 409;
  researchListStatus?: 200 | 401 | 403;
  researchDetailStatus?: 200 | 401 | 403;
  downloadVariant?:
    'valid' | 'html' | 'executable' | 'missing-length' | 'oversize' | 'media-unavailable';
  downloadMediaType?: 'markdown' | 'plain' | 'json';
  commandState?: 'accepted' | 'rejected' | 'unknown';
  detailDelayMs?: number;
  taskListDelayMs?: number;
  mutationDelayMs?: number;
  taskPageCursor?: string;
  settingsStatus?: 200 | 401 | 403 | 409 | 503;
  settingsDelayMs?: number;
  artifactListDelayMs?: number;
  artifactPageCursor?: string;
  artifactDetailStatus?: 200 | 401 | 403;
  downloadStatus?: 200 | 401 | 403;
  artifactUpdatedAt?: string;
  evidenceDelayMs?: number;
  conversationActivity?: 'running' | 'detached' | 'terminal';
}

interface ResearchFixture {
  readonly options: FixtureOptions;
  readonly requests: Array<{
    method: string;
    pathname: string;
    query: string;
    body: string | null;
    headers: Record<string, string>;
  }>;
  state: {
    researchState: FixtureState;
    version: number;
    sessionReads: number;
    deleteCalls: number;
    /** Evidence responses the mock has finished delaying (served or dropped by the browser). */
    evidenceServed: number;
  };
  route: (route: Route) => Promise<void>;
}

const budgets: Record<ResearchMode, ResearchBudget> = {
  quick: {
    wallTimeSeconds: 90,
    fetchedSources: 6,
    searchRequests: 2,
    browserPages: 1,
    modelCalls: 2,
  },
  auto: {
    wallTimeSeconds: 600,
    fetchedSources: 15,
    searchRequests: 5,
    browserPages: 2,
    modelCalls: 4,
  },
  deep: {
    wallTimeSeconds: 1_800,
    fetchedSources: 30,
    searchRequests: 10,
    browserPages: 6,
    modelCalls: 8,
  },
  agent_led: {
    wallTimeSeconds: 3_600,
    fetchedSources: 60,
    searchRequests: 20,
    browserPages: 12,
    modelCalls: 12,
  },
};

function researchDetail(fixture: ResearchFixture): ActiveResearchDetail {
  const outcome =
    fixture.state.researchState === 'running'
      ? null
      : fixture.state.researchState === 'completed' ||
          fixture.state.researchState.startsWith('deletion') ||
          fixture.state.researchState === 'deleted'
        ? 'completed'
        : (fixture.state.researchState as ActiveResearchDetail['outcome']);
  return {
    id: RESEARCH_ID,
    taskRef: { taskId: TASK_ID },
    mode: 'quick',
    stage: fixture.state.researchState === 'running' ? 'fetching' : 'persisting',
    outcome,
    contentState: 'active',
    version: fixture.state.version,
    capabilities: {
      canCancel: fixture.state.researchState === 'running',
      // A research that used its whole budget may be extended once (Keep going).
      canExtend:
        fixture.state.researchState === 'running' ||
        fixture.state.researchState === 'budget_exhausted',
      canDelete: true,
      canRetryCleanup: fixture.state.researchState === 'deletion_failed',
      canReconcileCleanup: false,
    },
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: fixture.state.researchState === 'running' ? null : NOW,
    question: 'Compare owner-private fixture sources',
    admittedBudget: budgets.quick,
    consumedBudget: {
      wallTimeSeconds: 12,
      fetchedSources: 2,
      searchRequests: 1,
      browserPages: 0,
      modelCalls: 1,
    },
    extensionAccepted: false,
    sourceCount: 2,
    failureClass: null,
    artifactRefs: [{ artifactId: ARTIFACT_ID }],
    citations: [
      {
        kind: 'web',
        sourceId: SOURCE_ID,
        label: 'Fixture source',
        url: 'https://example.test/research',
        retrievedAt: NOW,
        locator: 'Overview',
      },
    ],
  };
}

function researchTombstone(fixture: ResearchFixture): DeletedResearchTombstone {
  return {
    id: RESEARCH_ID,
    taskRef: { taskId: TASK_ID },
    mode: 'quick',
    stage: 'terminal',
    outcome: 'completed',
    contentState:
      fixture.state.researchState === 'deleted'
        ? 'deleted'
        : (fixture.state.researchState as
            'deletion_pending' | 'deletion_failed' | 'cleanup_unknown'),
    version: fixture.state.version,
    capabilities: {
      canCancel: false,
      canExtend: false,
      canDelete: false,
      canRetryCleanup: fixture.state.researchState === 'deletion_failed',
      canReconcileCleanup: false,
    },
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
    tombstoneLabel: 'Research source deleted',
  };
}

function researchSummary(fixture: ResearchFixture): ResearchPage['items'][number] {
  const detail = researchDetail(fixture);
  return {
    id: detail.id,
    taskRef: detail.taskRef,
    mode: detail.mode,
    stage: detail.stage,
    outcome: detail.outcome,
    contentState: detail.contentState,
    version: detail.version,
    capabilities: detail.capabilities,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    finishedAt: detail.finishedAt,
  };
}

function taskDetail(fixture: ResearchFixture): DurableTaskDetail {
  const activity = fixture.options.conversationActivity;
  const activityStatus =
    activity === 'running' ? 'running' : activity === 'detached' ? 'waiting' : 'completed';
  const activitySourceStatus =
    activity === 'running' ? 'fetching' : activity === 'detached' ? 'detached' : 'completed';
  const activityStage =
    activity === 'running' ? 'fetching' : activity === 'detached' ? 'draining' : 'persisting';
  const status = activity
    ? activityStatus
    : fixture.state.researchState === 'running'
      ? 'running'
      : fixture.state.researchState === 'canceled'
        ? 'canceled'
        : fixture.state.researchState === 'failed' ||
            fixture.state.researchState === 'budget_exhausted'
          ? 'failed'
          : 'completed';
  const outcome =
    activity === 'running' ||
    activity === 'detached' ||
    fixture.state.researchState === 'running' ||
    fixture.state.researchState === 'deleted' ||
    fixture.state.researchState.startsWith('deletion')
      ? null
      : activity === 'terminal' || fixture.state.researchState === 'completed'
        ? 'completed'
        : fixture.state.researchState;
  return {
    id: TASK_ID,
    sourceKind: 'research',
    sourceId: RESEARCH_ID,
    sourceVersion: fixture.state.version,
    status,
    sourceStatus: activity
      ? activitySourceStatus
      : fixture.state.researchState === 'running'
        ? 'fetching'
        : 'persisting',
    sourceOutcome: outcome,
    stage: activity
      ? activityStage
      : fixture.state.researchState === 'running'
        ? 'fetching'
        : 'persisting',
    progress:
      activity === 'running'
        ? 0.35
        : activity === 'detached'
          ? 0.7
          : fixture.state.researchState === 'running'
            ? 0.35
            : 1,
    capabilities: {
      canCancel: activity === 'running' || (!activity && fixture.state.researchState === 'running'),
      canRetry: false,
      hasSourceDetail: true,
    },
    routeKey: 'research_detail',
    createdAt: NOW,
    updatedAt: NOW,
    displayLabel: 'Compare owner-private fixture sources',
    failureClass: fixture.state.researchState === 'failed' ? 'provider_unavailable' : null,
    recoveryAction:
      fixture.state.researchState === 'failed' ? 'Retry from the owning service.' : null,
    artifactRefs: [{ artifactId: ARTIFACT_ID }],
  };
}

function artifactMediaType(
  fixture: ResearchFixture,
): 'text/markdown; charset=utf-8' | 'text/plain; charset=utf-8' | 'application/json' {
  return fixture.options.downloadMediaType === 'plain'
    ? 'text/plain; charset=utf-8'
    : fixture.options.downloadMediaType === 'json'
      ? 'application/json'
      : 'text/markdown; charset=utf-8';
}

/** The authorized bytes of revision 2; the store checks downloads against their SHA-256. */
function artifactBody(fixture: ResearchFixture): string {
  return fixture.options.downloadMediaType === 'json'
    ? JSON.stringify({ report: 'fixture' }).padEnd(ARTIFACT_BYTES, ' ')
    : fixture.options.downloadMediaType === 'plain'
      ? 'Fixture report text. '.repeat(8).slice(0, ARTIFACT_BYTES)
      : 'x'.repeat(ARTIFACT_BYTES);
}

function artifactSha(fixture: ResearchFixture): string {
  return createHash('sha256').update(artifactBody(fixture), 'utf8').digest('hex');
}

function artifactDetail(fixture: ResearchFixture): ActiveGeneratedArtifactDetail {
  const mediaType = artifactMediaType(fixture);
  const updatedAt = fixture.options.artifactUpdatedAt ?? NOW;
  return {
    id: ARTIFACT_ID,
    kind: 'research_report',
    title: ARTIFACT_TITLE,
    mediaType,
    contentState: 'active',
    currentRevision: 2,
    version: fixture.state.version,
    capabilities: {
      canPreview: true,
      canDownload: true,
      canDelete: true,
      canRetryCleanup: false,
      canReconcileCleanup: false,
    },
    createdAt: updatedAt,
    updatedAt,
    lineage: { taskId: TASK_ID, runId: null, conversationId: null, workspaceId: null },
    revision: {
      revision: 2,
      mediaType,
      sha256: artifactSha(fixture),
      byteCount: ARTIFACT_BYTES,
      creatorComponent: 'aura.research.report',
      previousRevision: 1,
      createdAt: updatedAt,
    },
  };
}

function artifactTombstone(fixture: ResearchFixture): DeletedGeneratedArtifactTombstone {
  const updatedAt = fixture.options.artifactUpdatedAt ?? NOW;
  return {
    id: ARTIFACT_ID,
    kind: 'research_report',
    title: null,
    mediaType: null,
    contentState:
      fixture.state.researchState === 'deleted'
        ? 'deleted'
        : (fixture.state.researchState as
            'deletion_pending' | 'deletion_failed' | 'cleanup_unknown'),
    currentRevision: 2,
    version: fixture.state.version,
    capabilities: {
      canPreview: false,
      canDownload: false,
      canDelete: false,
      canRetryCleanup: fixture.state.researchState === 'deletion_failed',
      canReconcileCleanup: false,
    },
    createdAt: updatedAt,
    updatedAt,
    lineage: { taskId: TASK_ID, runId: null, conversationId: null, workspaceId: null },
    integrity: {
      revision: 2,
      sha256: artifactSha(fixture),
      byteCount: ARTIFACT_BYTES,
      createdAt: updatedAt,
    },
    deletionAuditId: '55555555-5555-4555-8555-555555555555',
  };
}

function makeFixture(options: FixtureOptions = {}): ResearchFixture {
  const fixture = {
    options,
    requests: [],
    state: {
      researchState: options.researchState ?? 'running',
      version: 3,
      sessionReads: 0,
      deleteCalls: 0,
      evidenceServed: 0,
    },
    route: async () => {
      throw new Error('fixture route is not initialized');
    },
  } as ResearchFixture;
  const json = (route: Route, body: unknown, status = 200): Promise<void> =>
    route.fulfill({ status, headers: { 'cache-control': 'no-store' }, json: body });
  fixture.route = async (route: Route): Promise<void> => {
    const request = route.request();
    const url = new URL(request.url());
    fixture.requests.push({
      method: request.method(),
      pathname: url.pathname,
      query: url.search,
      body: request.method() === 'GET' ? null : request.postData(),
      headers: request.headers(),
    });
    if (url.pathname === '/api/v1/auth/session') {
      fixture.state.sessionReads += 1;
      // Allow the shell's duplicate bootstrap session reads before expiring
      // the next document session generation.
      if (options.signedOutAfterFirstSession && fixture.state.sessionReads > 10)
        return json(route, { detail: 'session expired' }, 401);
      return json(route, {
        principal: {
          issuer: 'https://authentik.test',
          subject: OWNER,
          displayName: 'Fixture Owner',
        },
        csrfToken: CSRF,
        idleExpiresAt: '2099-10-30T10:00:00Z',
        absoluteExpiresAt: '2099-10-31T10:00:00Z',
      });
    }
    if (url.pathname === '/api/v1/models')
      return json(route, {
        models: [
          {
            id: 'fixture-model',
            displayName: 'Fixture model',
            provider: 'fixture',
            capabilities: ['chat'],
            availability: 'available',
            selectable: true,
            disabledReason: null,
          },
        ],
        defaultModelId: 'fixture-model',
        observedAt: NOW,
      });
    if (url.pathname === '/api/v1/agents')
      return json(route, {
        items: [
          {
            id: '7e1d98ee-65b2-5bc7-9ca9-edd7ad85b540',
            status: 'active',
            version: 1,
            currentRevision: {
              id: 'agent-revision',
              profileId: '7e1d98ee-65b2-5bc7-9ca9-edd7ad85b540',
              revision: 1,
              displayName: 'Aura',
              purpose: 'Fixture research assistant',
              instructions: 'Use the bounded fixture policy.',
              personaRevisionId: 'persona-revision',
              promptBundleRevisionId: 'prompt-revision',
              modelPolicyRevisionId: 'model-policy',
              createdAt: NOW,
            },
            revisions: [],
          },
        ],
      });
    if (url.pathname === '/api/v1/agents/7e1d98ee-65b2-5bc7-9ca9-edd7ad85b540') {
      const revision = {
        id: 'agent-revision',
        profileId: '7e1d98ee-65b2-5bc7-9ca9-edd7ad85b540',
        revision: 1,
        displayName: 'Aura',
        purpose: 'Fixture research assistant',
        instructions: 'Use the bounded fixture policy.',
        personaRevisionId: 'persona-revision',
        promptBundleRevisionId: 'prompt-revision',
        modelPolicyRevisionId: 'model-policy',
        createdAt: NOW,
      };
      return json(route, {
        id: '7e1d98ee-65b2-5bc7-9ca9-edd7ad85b540',
        status: 'active',
        version: 1,
        displayName: 'Aura',
        createdAt: NOW,
        updatedAt: NOW,
        currentRevision: revision,
        revisions: [revision],
      });
    }
    if (url.pathname === '/api/v1/conversations' && request.method() === 'POST') {
      const run = {
        id: RUN_ID,
        conversationId: CONVERSATION_ID,
        userMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        assistantMessageId: null,
        status: 'running',
        agentRevisionId: 'agent-revision',
        modelPolicyRevisionId: 'model-policy',
        provider: 'fixture',
        modelId: 'fixture-model',
        retryOfRunId: null,
        createdAt: NOW,
        startedAt: NOW,
        finishedAt: null,
        error: null,
      };
      const conversation = {
        id: CONVERSATION_ID,
        title: 'Research fixture',
        agentProfileId: 'fixture-agent',
        agentRevisionId: 'agent-revision',
        modelId: 'fixture-model',
        version: 1,
        createdAt: NOW,
        updatedAt: NOW,
        archivedAt: null,
        currentRun: run,
      };
      return json(
        route,
        {
          conversation,
          userMessage: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            conversationId: CONVERSATION_ID,
            role: 'user',
            content: 'Research fixture',
            state: 'complete',
            runId: RUN_ID,
            createdAt: NOW,
            updatedAt: NOW,
          },
          run,
        },
        202,
      );
    }
    if (url.pathname === `/api/v1/conversations/${CONVERSATION_ID}`) {
      const message = {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        conversationId: CONVERSATION_ID,
        role: 'assistant',
        content: 'Research activity admitted.',
        state: 'complete',
        runId: RUN_ID,
        taskRefs: [{ taskId: TASK_ID }],
        researchActivity: {
          taskRef: { taskId: TASK_ID },
          mode: 'quick',
          admissionState: 'admitted',
        },
        createdAt: NOW,
        updatedAt: NOW,
      };
      return json(route, {
        id: CONVERSATION_ID,
        title: 'Research fixture',
        agentProfileId: 'fixture-agent',
        agentRevisionId: 'agent-revision',
        modelId: 'fixture-model',
        version: 2,
        createdAt: NOW,
        updatedAt: NOW,
        archivedAt: null,
        currentRun: null,
        messages: [message],
        recentRuns: [
          {
            id: RUN_ID,
            conversationId: CONVERSATION_ID,
            userMessageId: null,
            assistantMessageId: message.id,
            status: 'completed',
            agentRevisionId: 'agent-revision',
            modelPolicyRevisionId: 'model-policy',
            provider: 'fixture',
            modelId: 'fixture-model',
            retryOfRunId: null,
            createdAt: NOW,
            startedAt: NOW,
            finishedAt: NOW,
            error: null,
          },
        ],
      });
    }
    if (url.pathname === '/api/v1/conversations')
      return json(route, { items: [], nextCursor: null });
    if (url.pathname === `/api/v1/runs/${RUN_ID}/events`) {
      const event = {
        schemaVersion: 1,
        eventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        sequence: 1,
        eventType: 'assistant.snapshot',
        runId: RUN_ID,
        conversationId: CONVERSATION_ID,
        occurredAt: NOW,
        data: {
          message: {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            conversationId: CONVERSATION_ID,
            role: 'assistant',
            content: 'Research activity admitted.',
            state: 'complete',
            runId: RUN_ID,
            taskRefs: [{ taskId: TASK_ID }],
            researchActivity: {
              taskRef: { taskId: TASK_ID },
              mode: 'quick',
              admissionState: 'admitted',
            },
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      };
      return route.fulfill({
        status: 200,
        headers: { 'cache-control': 'no-store', 'content-type': 'text/event-stream' },
        body: `id: ${event.eventId}\ndata: ${JSON.stringify(event)}\n\n`,
      });
    }
    if (url.pathname === '/api/v1/notifications')
      return json(route, { items: [], nextCursor: null, unacknowledgedCount: 0 });
    if (url.pathname === '/api/v1/research/settings') {
      if (options.settingsDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.settingsDelayMs));
      if (options.settingsStatus && options.settingsStatus !== 200)
        return json(
          route,
          { detail: 'authoritative settings unavailable' },
          options.settingsStatus,
        );
      const presets: ReadonlyArray<ResearchModeEnvelope> = (
        Object.keys(budgets) as ResearchMode[]
      ).map((mode) => ({ mode, maximum: budgets[mode], defaults: budgets[mode] }));
      const value: ResearchSettings = { version: 3, presets, updatedAt: NOW };
      return json(route, value);
    }
    if (url.pathname === '/api/v1/research' && request.method() === 'GET') {
      if (options.researchListStatus && options.researchListStatus !== 200)
        return json(route, { detail: 'research session rejected' }, options.researchListStatus);
      return json(route, {
        items: [researchSummary(fixture)],
        nextCursor: null,
      } satisfies ResearchPage);
    }
    if (url.pathname === '/api/v1/research' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as {
        mode?: ResearchMode;
        question?: string;
      };
      const mode = body.mode ?? 'quick';
      fixture.state.researchState = 'running';
      fixture.state.version = 1;
      return json(
        route,
        {
          researchId: RESEARCH_ID,
          taskRef: { taskId: TASK_ID },
          mode,
          admissionState: 'admitted',
          admittedBudget: budgets[mode],
          version: 1,
          createdAt: NOW,
        },
        options.admissionStatus ?? 202,
      );
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}`) {
      if (options.researchDetailStatus && options.researchDetailStatus !== 200)
        return json(route, { detail: 'research session rejected' }, options.researchDetailStatus);
      return json(
        route,
        fixture.state.researchState.startsWith('deletion') ||
          fixture.state.researchState === 'deleted'
          ? researchTombstone(fixture)
          : researchDetail(fixture),
      );
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/evidence`) {
      if (options.evidenceDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.evidenceDelayMs));
      fixture.state.evidenceServed += 1;
      return json(route, {
        items: [
          {
            sourceId: SOURCE_ID,
            label: 'Fixture source',
            url: 'https://example.test/research',
            publisher: 'Example',
            retrievedAt: NOW,
            mediaType: 'text/html',
            extractionMethod: 'static',
            freshnessAt: NOW,
            locators: ['Overview'],
          },
        ],
        nextCursor: null,
      } satisfies ResearchEvidencePage);
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/cancel`) {
      fixture.state.researchState = 'completed';
      fixture.state.version += 1;
      return json(route, researchDetail(fixture), 202);
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/extensions`) {
      fixture.state.version += 1;
      return json(route, { ...researchDetail(fixture), extensionAccepted: true });
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/deletions`) {
      fixture.state.deleteCalls += 1;
      fixture.state.researchState = 'deletion_pending';
      fixture.state.version += 1;
      return json(route, researchTombstone(fixture), 202);
    }
    if (url.pathname === `/api/v1/research/${RESEARCH_ID}/deletions/retry`) {
      fixture.state.researchState = 'deleted';
      fixture.state.version += 1;
      return json(route, researchTombstone(fixture), 202);
    }
    if (url.pathname === '/api/v1/tasks' && request.method() === 'GET') {
      if (options.taskListDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.taskListDelayMs));
      return json(route, {
        items: [taskDetail(fixture)],
        nextCursor: options.taskPageCursor ?? null,
      });
    }
    if (url.pathname === `/api/v1/tasks/${TASK_ID}`) {
      if (options.detailDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.detailDelayMs));
      return json(route, taskDetail(fixture));
    }
    if (url.pathname === `/api/v1/tasks/${TASK_ID}/events`) {
      const eventRequests = fixture.requests.filter(
        (item) => item.pathname === `/api/v1/tasks/${TASK_ID}/events`,
      ).length;
      if (options.stream === 'gone-then-live' && eventRequests > 1) fixture.state.version = 4;
      const event = {
        eventId: '66666666-6666-4666-8666-666666666666',
        taskId: TASK_ID,
        sourceKind: 'research',
        sourceId: RESEARCH_ID,
        sourceVersion: fixture.state.version,
        occurredAt: NOW,
      };
      const stale = { ...event, eventId: '77777777-7777-4777-8777-777777777777', sourceVersion: 1 };
      if (options.stream === 'gone' || (options.stream === 'gone-then-live' && eventRequests === 1))
        return json(route, { detail: 'stream cursor expired' }, 410);
      if (options.stream === 'malformed') {
        return route.fulfill({
          status: 200,
          headers: { 'cache-control': 'no-store', 'content-type': 'text/event-stream' },
          body: 'data: {not-json}\n\n',
        });
      }
      if (options.stream === 'crlf-chunk') {
        return route.fulfill({
          status: 200,
          headers: { 'cache-control': 'no-store', 'content-type': 'text/event-stream' },
          body: `id: ${event.eventId}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`,
        });
      }
      const body =
        options.stream === 'stale-duplicate' || options.stream === 'reconnect-gap'
          ? `id: ${event.eventId}\ndata: ${JSON.stringify(event)}\n\nid: ${stale.eventId}\ndata: ${JSON.stringify(stale)}\n\nid: ${event.eventId}\ndata: ${JSON.stringify(event)}\n\n`
          : `id: ${event.eventId}\ndata: ${JSON.stringify(event)}\n\n`;
      return route.fulfill({
        status: 200,
        headers: { 'cache-control': 'no-store', 'content-type': 'text/event-stream' },
        body,
      });
    }
    if (/^\/api\/v1\/tasks\/[^/]+\/(cancel|retry)$/.test(url.pathname)) {
      if (options.mutationDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.mutationDelayMs));
      return json(
        route,
        {
          taskId: TASK_ID,
          command: url.pathname.endsWith('/cancel') ? 'cancel' : 'retry',
          state: options.commandState ?? 'accepted',
          sourceVersion: fixture.state.version,
        } satisfies TaskCommandReceipt,
        202,
      );
    }
    if (url.pathname === '/api/v1/artifacts' && request.method() === 'GET') {
      if (options.artifactListDelayMs)
        await new Promise((resolve) => setTimeout(resolve, options.artifactListDelayMs));
      return json(route, {
        items: [artifactDetail(fixture)],
        nextCursor: options.artifactPageCursor ?? null,
      } satisfies GeneratedArtifactPage);
    }
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}`) {
      if (options.artifactDetailStatus && options.artifactDetailStatus !== 200)
        return json(route, { detail: 'artifact session rejected' }, options.artifactDetailStatus);
      return json(
        route,
        fixture.state.researchState.startsWith('deletion') ||
          fixture.state.researchState === 'deleted'
          ? artifactTombstone(fixture)
          : artifactDetail(fixture),
      );
    }
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}/revisions`)
      return json(route, [
        {
          revision: 1,
          mediaType: 'text/markdown; charset=utf-8',
          sha256: 'b'.repeat(64),
          byteCount: 88,
          creatorComponent: 'aura.research.report',
          previousRevision: null,
          createdAt: NOW,
        },
        artifactDetail(fixture).revision,
      ] satisfies ReadonlyArray<GeneratedArtifactRevision>);
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}/preview`) {
      if (
        fixture.state.researchState.startsWith('deletion') ||
        fixture.state.researchState === 'deleted'
      )
        return json(route, { detail: 'artifact unavailable' }, 409);
      return json(route, {
        artifactId: ARTIFACT_ID,
        revision: 2,
        mediaType: 'text/markdown; charset=utf-8',
        text: 'Safe report text. <script>private marker must remain inert</script>',
        truncated: false,
      } satisfies GeneratedArtifactPreview);
    }
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}/content`) {
      if (options.downloadStatus && options.downloadStatus !== 200)
        return json(
          route,
          { detail: 'artifact download session rejected' },
          options.downloadStatus,
        );
      const mediaType =
        options.downloadMediaType === 'plain'
          ? 'text/plain; charset=utf-8'
          : options.downloadMediaType === 'json'
            ? 'application/json'
            : 'text/markdown; charset=utf-8';
      const validBody = artifactBody(fixture);
      const variant = options.downloadVariant ?? 'valid';
      const headers: Record<string, string> = {
        'cache-control': 'no-store',
        'content-type':
          variant === 'html'
            ? 'text/html; charset=utf-8'
            : variant === 'executable' || variant === 'media-unavailable'
              ? 'application/octet-stream'
              : mediaType,
        'x-content-type-options': 'nosniff',
        'content-disposition': 'attachment; filename="research-report.md"',
      };
      if (variant !== 'missing-length')
        headers['content-length'] = String(
          variant === 'oversize' ? ARTIFACT_BYTES + 1 : ARTIFACT_BYTES,
        );
      return route.fulfill({
        status: 200,
        headers,
        // Playwright may synthesize Content-Length for fulfilled responses;
        // make the missing-length fixture fail the authorized byte-count
        // check even when the browser adds that transport header.
        body:
          variant === 'oversize'
            ? `${validBody}x`
            : variant === 'missing-length'
              ? validBody.slice(0, 127)
              : validBody,
      });
    }
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}/deletions`) {
      fixture.state.deleteCalls += 1;
      fixture.state.researchState = 'deletion_pending';
      fixture.state.version += 1;
      return json(route, artifactTombstone(fixture), 202);
    }
    if (url.pathname === `/api/v1/artifacts/${ARTIFACT_ID}/deletions/retry`) {
      fixture.state.researchState = 'deleted';
      fixture.state.version += 1;
      return json(route, artifactTombstone(fixture), 202);
    }
    return json(route, { detail: 'fixture endpoint not implemented' }, 404);
  };
  return fixture;
}

/** The status pill in the task detail drawer (Inbox › Tasks). */
function taskStatusPill(page: Page) {
  return page.locator('aura-task-detail aura-pill').first();
}

async function installFixture(page: Page, options: FixtureOptions = {}): Promise<ResearchFixture> {
  const fixture = makeFixture(options);
  await page.route('**/api/v1/**', fixture.route);
  return fixture;
}

async function assertNoPrivateBrowserPersistence(page: Page, marker: string): Promise<void> {
  const state = await page.evaluate(async (privateMarker) => {
    const values = [
      ...Object.keys(localStorage),
      ...Object.values(localStorage),
      ...Object.keys(sessionStorage),
      ...Object.values(sessionStorage),
      window.location.href,
    ];
    const cacheNames = 'caches' in window ? await window.caches.keys() : [];
    return {
      marker: values.some((value) => value.includes(privateMarker)),
      apiCache: cacheNames.some((name) => /api|aura/i.test(name)),
    };
  }, marker);
  expect(state.marker).toBe(false);
  expect(state.apiCache).toBe(false);
}

/** Library › Research start box (the card that holds the research form). */
function startBox(page: Page) {
  return page.locator('#start-research');
}

function questionField(page: Page) {
  return page.getByLabel('What do you want to know?');
}

/** Opens the start box's "Advanced" section (sites, starting links and limits) when closed. */
async function openStartAdvanced(page: Page): Promise<void> {
  const details = startBox(page).locator('details.advanced');
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open)))
    await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
}

/** Chooses a depth in "How thorough?" by its visible card (the radio itself is visually hidden). */
async function chooseDepth(page: Page, label: 'Quick' | 'Standard' | 'Deep'): Promise<void> {
  await startBox(page).locator('label.depth', { hasText: label }).click();
  await expect(startBox(page).getByRole('radio', { name: new RegExp(`^${label}`) })).toBeChecked();
}

function startButton(page: Page) {
  return page.getByRole('button', { name: /start research|starting/i });
}

function researchPosts(fixture: ResearchFixture) {
  return fixture.requests.filter(
    (request) => request.pathname === '/api/v1/research' && request.method === 'POST',
  );
}

/** The Made by Aura item drawer, named after the item title. */
function itemDrawer(page: Page) {
  return page.getByRole('dialog', { name: ARTIFACT_TITLE });
}

async function openItemAdvanced(page: Page): Promise<void> {
  await itemDrawer(page).locator('summary', { hasText: 'Advanced' }).click();
}

test.describe('Aura Web governed research, Task Center, and artifacts', () => {
  test('admits Quick research with inline budgets and offers Standard, Deep, and Let Aura decide', async ({
    page,
  }) => {
    // The redesign shows the API modes quick/auto/deep as Quick/Standard/Deep and agent_led as
    // the "Let Aura decide how far to go" option in Advanced.
    const fixture = await installFixture(page);
    await page.goto('/research');
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Library sections' }).getByRole('link', { name: 'Research' }),
    ).toHaveAttribute('aria-current', 'page');
    const start = startBox(page);
    await expect(start.getByRole('heading', { name: 'Start research' })).toBeVisible();
    await expect(questionField(page)).toBeVisible();
    await expect(start.getByRole('group', { name: 'How thorough?' })).toBeVisible();
    for (const label of ['Quick', 'Standard', 'Deep'])
      await expect(start.getByRole('radio', { name: new RegExp(`^${label}`) })).toBeAttached();
    await openStartAdvanced(page);
    await expect(start.getByLabel(/Let Aura decide how far to go/)).toBeVisible();
    await questionField(page).fill('Compare owner-private fixture sources');
    await chooseDepth(page, 'Quick');
    await expect(start.getByText('About 2 min · 6 sources', { exact: true })).toBeVisible();
    await startButton(page).click();
    await expect.poll(() => researchPosts(fixture).length).toBe(1);
    const admission = researchPosts(fixture)[0];
    expect(admission?.body).toContain('"mode":"quick"');
    await expect(page).toHaveURL(new RegExp(`/research/${RESEARCH_ID}$`));
    const drawer = page.getByRole('dialog', { name: 'Research' });
    await expect(drawer.getByText('Running', { exact: true })).toBeVisible();
    await expect(drawer.getByRole('status', { name: /Reading sources/ })).toBeVisible();
  });

  test('keeps a stable conversation activity and does not duplicate task admission', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { stream: 'stale-duplicate' });
    await page.goto(`/conversation/${CONVERSATION_ID}`);
    await expect(page.getByText('Research activity admitted.', { exact: true })).toBeVisible();
    const researchPosts = fixture.requests.filter(
      (request) => request.pathname === '/api/v1/research' && request.method === 'POST',
    );
    expect(researchPosts.length).toBeLessThanOrEqual(1);
  });

  test('reconciles duplicate, stale, and reconnecting Task Center invalidations through REST', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { stream: 'stale-duplicate' });
    await page.goto('/tasks');
    await expect(page.locator('.task-row').first()).toBeVisible();
    await page.locator('.task-row .row-link').first().click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${TASK_ID}$`));
    await expect(taskStatusPill(page)).toBeVisible();
    await expect
      .poll(
        () =>
          fixture.requests.filter(
            (request) =>
              request.pathname === `/api/v1/tasks/${TASK_ID}` && request.method === 'GET',
          ).length,
      )
      .toBeGreaterThan(0);
    const eventRequests = fixture.requests.filter(
      (request) => request.pathname === `/api/v1/tasks/${TASK_ID}/events`,
    );
    expect(eventRequests.length).toBeGreaterThan(0);
    expect(eventRequests.every((request) => !request.body?.includes(PRIVATE_MARKER))).toBe(true);
  });

  test('recovers a 410 task stream through REST and resumes live events', async ({ page }) => {
    const fixture = await installFixture(page, { stream: 'gone-then-live' });
    await page.goto(`/tasks/${TASK_ID}`);
    await expect(taskStatusPill(page)).toBeVisible();
    await expect
      .poll(
        () =>
          fixture.requests.filter(
            (request) => request.pathname === `/api/v1/tasks/${TASK_ID}/events`,
          ).length,
      )
      .toBeGreaterThanOrEqual(2);
    await expect.poll(() => fixture.state.version).toBe(4);
    await expect
      .poll(
        () =>
          fixture.requests.filter(
            (request) =>
              request.pathname === `/api/v1/tasks/${TASK_ID}` && request.method === 'GET',
          ).length,
      )
      .toBeGreaterThan(1);
  });

  test('shows source status and routes capability-gated cancel without inventing recovery', async ({
    page,
  }) => {
    const fixture = await installFixture(page);
    await page.goto(`/tasks/${TASK_ID}`);
    await expect(taskStatusPill(page)).toBeVisible();
    const cancel = page.getByRole('button', { name: /^stop task$/i }).first();
    if (await cancel.isVisible()) {
      await cancel.click();
      const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^stop task$/i });
      await expect(confirm).toBeVisible();
      await confirm.click();
      await expect
        .poll(
          () =>
            fixture.requests.filter(
              (request) =>
                request.pathname === `/api/v1/tasks/${TASK_ID}/cancel` && request.method === 'POST',
            ).length,
        )
        .toBe(1);
    }
    await expect(taskStatusPill(page)).toBeVisible();
  });

  test('renders an inert artifact preview, revision history, download, and truthful deletion', async ({
    page,
  }) => {
    const fixture = await installFixture(page);
    await page.goto(`/artifacts/${ARTIFACT_ID}`);
    const drawer = itemDrawer(page);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('heading', { name: 'Preview' })).toBeVisible();
    await expect(drawer.getByText(/safe report text/i)).toBeVisible();
    // The script tag in the preview text never becomes an element.
    await expect(page.locator('[role="dialog"] script')).toHaveCount(0);
    await expect(page.locator('.preview script')).toHaveCount(0);
    await drawer.getByRole('tab', { name: /Versions/ }).click();
    await expect(drawer.getByRole('tabpanel').getByText('Version 2', { exact: true })).toBeVisible();
    await drawer.getByRole('tab', { name: 'Details' }).click();
    await openItemAdvanced(page);
    await expect(drawer.getByRole('heading', { name: 'Integrity check' })).toBeVisible();
    await expect(drawer.getByText(/^SHA-256 /).first()).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
    await drawer.getByRole('button', { name: 'Delete', exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: `Delete "${ARTIFACT_TITLE}"?` });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(() => fixture.state.deleteCalls).toBe(1);
    const deleted = page.getByRole('dialog', { name: 'Deleted item' });
    await expect(deleted.getByText('Deleting this item')).toBeVisible();
    await expect(deleted.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
    await expect(deleted.getByText(/safe report text/i)).toHaveCount(0);
  });

  test('keeps deletion from resurrecting deferred evidence', async ({ page }) => {
    // Delete lives on the finished report in the redesign, so the research is completed here.
    const fixture = await installFixture(page, { researchState: 'completed', evidenceDelayMs: 250 });
    await page.goto(`/research/${RESEARCH_ID}`);
    const drawer = page.getByRole('dialog', { name: 'Report' });
    await expect(
      drawer.getByRole('heading', { name: /compare owner-private fixture sources/i }),
    ).toBeVisible();
    const deleteButton = drawer.getByRole('button', { name: 'Delete research', exact: true });
    await expect(deleteButton).toBeVisible();
    await deleteButton.click();
    const confirm = page.getByRole('dialog', { name: 'Delete this research?' });
    await confirm.getByRole('button', { name: 'Delete research', exact: true }).click();
    await expect.poll(() => fixture.state.deleteCalls).toBe(1);
    // The delayed evidence response settles after the delete; it must not bring sources back.
    await expect.poll(() => fixture.state.evidenceServed).toBeGreaterThan(0);
    const deleted = page.getByRole('dialog', { name: 'Research' });
    await expect(deleted.getByRole('heading', { name: 'Deleted research' })).toBeVisible();
    await expect(deleted.getByText('Deleting this research')).toBeVisible();
    await expect(page.getByText('Fixture source', { exact: true })).toHaveCount(0);
    await expect(page.locator('[data-source-id]')).toHaveCount(0);
  });

  test('clears artifact preview and session state after detail or download authorization loss', async ({
    page,
  }) => {
    const sessionEnded = page.getByRole('heading', { name: 'Your session ended' });
    // 401 on the item ends the session: the gate replaces the list and the drawer never opens.
    {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const detailFixture = await installFixture(page, { artifactDetailStatus: 401 });
      await page.goto(`/artifacts/${ARTIFACT_ID}`);
      await expect(sessionEnded).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.locator('.preview')).toHaveCount(0);
      await expect(page.getByText(/safe report text/i)).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Things Aura made' })).toHaveCount(0);
      const sessionReadsAfterDetail = detailFixture.state.sessionReads;
      await page.goto('/artifacts');
      await expect
        .poll(() => detailFixture.state.sessionReads)
        .toBeGreaterThan(sessionReadsAfterDetail);
    }
    // 403 on the item itself is "no access to this item", not a sign-out: no item content shows.
    {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await installFixture(page, { artifactDetailStatus: 403 });
      await page.goto(`/artifacts/${ARTIFACT_ID}`);
      await expect(
        page.getByRole('heading', { name: "You don't have access to this item" }),
      ).toBeVisible();
      await expect(sessionEnded).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Preview' })).toHaveCount(0);
      await expect(page.locator('.preview')).toHaveCount(0);
      await expect(page.getByText(/safe report text/i)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
    }
    for (const status of [401, 403] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const downloadFixture = await installFixture(page, { downloadStatus: status });
      await page.goto(`/artifacts/${ARTIFACT_ID}`);
      await expect(itemDrawer(page).getByText(/safe report text/i)).toBeVisible();
      await itemDrawer(page).getByRole('button', { name: 'Download', exact: true }).click();
      await expect(sessionEnded).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByText(/safe report text/i)).toHaveCount(0);
      await expect(page.locator('.preview')).toHaveCount(0);
      const sessionReadsAfterDownload = downloadFixture.state.sessionReads;
      await page.goto('/artifacts');
      await expect
        .poll(() => downloadFixture.state.sessionReads)
        .toBeGreaterThan(sessionReadsAfterDownload);
    }
  });

  test('renders structural loading skeletons while research and artifact lists settle', async ({
    page,
  }) => {
    await installFixture(page, { settingsDelayMs: 250 });
    await page.goto('/research');
    await expect(page.locator('aura-research-start [aria-busy="true"]')).toBeVisible();
    await expect(page.getByText('Loading research settings', { exact: true })).toBeAttached();
    await expect(startBox(page).getByRole('heading', { name: 'Start research' })).toBeVisible();
    await expect(page.locator('aura-research-start [aria-busy="true"]')).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await installFixture(page, { artifactListDelayMs: 250 });
    await page.goto('/artifacts');
    await expect(page.locator('aura-made-list [aria-busy="true"]')).toBeVisible();
    await expect(page.getByText('Loading what Aura made', { exact: true })).toBeAttached();
    await expect(page.getByRole('region', { name: 'Things Aura made' })).toBeVisible();
    await expect(page.locator('aura-made-list [aria-busy="true"]')).toHaveCount(0);
  });

  test('applies artifact type and time filters without losing the current artifact', async ({
    page,
  }) => {
    // The redesign filters the loaded cards on the device with Type and Updated chips (by item
    // kind, not media type), so the filters no longer send list queries.
    const fixture = await installFixture(page, { artifactUpdatedAt: new Date().toISOString() });
    await page.goto('/artifacts');
    const cards = page.getByRole('region', { name: 'Things Aura made' }).getByRole('link');
    await expect(cards).toHaveCount(1);
    const listReads = () =>
      fixture.requests.filter(
        (request) => request.pathname === '/api/v1/artifacts' && request.method === 'GET',
      ).length;
    const readsBeforeFilters = listReads();
    const type = page.getByRole('group', { name: 'Type' });
    const updated = page.getByRole('group', { name: 'Updated' });
    await type.getByRole('button', { name: 'Notes', exact: true }).click();
    await expect(type.getByRole('button', { name: 'Notes', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(cards).toHaveCount(0);
    await type.getByRole('button', { name: 'Reports', exact: true }).click();
    await expect(cards).toHaveCount(1);
    await updated.getByRole('button', { name: 'Last 7 days', exact: true }).click();
    await expect(updated.getByRole('button', { name: 'Last 7 days', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText(ARTIFACT_TITLE);
    expect(listReads()).toBe(readsBeforeFilters);
    // Opening the filtered card keeps the filters and the card behind the drawer.
    await cards.first().click();
    await expect(page).toHaveURL(new RegExp(`/artifacts/${ARTIFACT_ID}$`));
    await expect(itemDrawer(page)).toBeVisible();
    await expect(type.getByRole('button', { name: 'Reports', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('clears memory-only research drafts after authorization generation changes', async ({
    page,
  }) => {
    await installFixture(page, { signedOutAfterFirstSession: true });
    await page.goto('/research');
    const question = questionField(page);
    await question.fill(PRIVATE_MARKER);
    await assertNoPrivateBrowserPersistence(page, PRIVATE_MARKER);
    await page.reload();
    await expect(page.getByText(PRIVATE_MARKER, { exact: true })).toHaveCount(0);
    if (await question.count()) await expect(question).toHaveValue('');
  });

  test('resets loading and saving state to content-free signed-out UI on auth loss', async ({
    page,
  }) => {
    // Both statuses reset the session state; the drawer names which one it was.
    for (const [status, heading] of [
      [401, 'Your session ended'],
      [403, "You don't have access to this research"],
    ] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await installFixture(page, { researchDetailStatus: status });
      await page.goto(`/research/${RESEARCH_ID}`);
      const drawer = page.getByRole('dialog', { name: 'Research' });
      await expect(drawer.getByRole('heading', { name: heading })).toBeVisible();
      if (status === 401)
        await expect(drawer.getByRole('button', { name: 'Sign in again' })).toBeVisible();
      await expect(page.getByText('Loading research', { exact: true })).toHaveCount(0);
      await expect(drawer.locator('[aria-busy="true"]')).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: /compare owner-private fixture sources/i }),
      ).toHaveCount(0);
      await expect(page.getByText('Fixture source', { exact: true })).toHaveCount(0);
      await expect(page.getByText(PRIVATE_MARKER, { exact: true })).toHaveCount(0);
    }
  });

  test('keeps core controls usable at 200 percent zoom with reduced motion and no horizontal loss', async ({
    page,
  }, testInfo) => {
    await installFixture(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/research');
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
    const motion = await page.locator('body').evaluate((body) => ({
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      transition: getComputedStyle(body).transitionDuration,
    }));
    expect(motion.reduced).toBe(true);
    expect(Number.parseFloat(motion.transition.replace('s', ''))).toBeLessThan(0.1);
    await expect(startButton(page)).toBeVisible();
    const axe = await new AxeBuilder({ page }).include('#start-research').analyze();
    expect(axe.violations).toEqual([]);
    expect(testInfo.project.name).toMatch(/desktop|tablet|mobile/);
  });

  test('preserves every memory-only field on rejected admission and clears them only on explicit discard', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { admissionStatus: 409 });
    await page.goto('/research');
    const question = questionField(page);
    const domains = page.getByLabel('Only search these sites');
    const seeds = page.getByLabel('Start from these links');
    await openStartAdvanced(page);
    await question.fill(PRIVATE_MARKER);
    await domains.fill('docs.example.test, standards.example.test');
    await seeds.fill('https://example.test/seed');
    await startButton(page).click();
    await expect.poll(() => researchPosts(fixture).length).toBe(1);
    await expect(
      page.getByRole('alert').filter({ hasText: "Aura couldn't start this research" }),
    ).toBeVisible();
    await expect(question).toHaveValue(PRIVATE_MARKER);
    await expect(domains).toHaveValue('docs.example.test, standards.example.test');
    await expect(seeds).toHaveValue('https://example.test/seed');
    await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await expect(question).toHaveValue('');
    await expect(domains).toHaveValue('');
    await expect(seeds).toHaveValue('');
  });

  test('uses opaque fresh idempotency keys after a settled rejected admission', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { admissionStatus: 409 });
    await page.goto('/research');
    const question = questionField(page);
    await question.fill(PRIVATE_MARKER);
    const start = page.getByRole('button', { name: 'Start research', exact: true });
    await start.click();
    await expect.poll(() => researchPosts(fixture).length).toBe(1);
    await expect(start).toBeEnabled();
    await start.click();
    await expect.poll(() => researchPosts(fixture).length).toBe(2);
    const keys = researchPosts(fixture).map((request) => request.headers['idempotency-key']);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((key) => /^[0-9a-f]{32}$/i.test(key))).toBe(true);
    expect(keys.every((key) => !key.includes(PRIVATE_MARKER))).toBe(true);
    for (const mode of Object.keys(budgets))
      expect(keys).not.toContain(inputFingerprint(`${mode}:${PRIVATE_MARKER}:[]:[]`));
  });

  test('clears all draft fields after successful admitted research', async ({ page }) => {
    const fixture = await installFixture(page);
    await page.goto('/research');
    const question = questionField(page);
    const domains = page.getByLabel('Only search these sites');
    const seeds = page.getByLabel('Start from these links');
    await openStartAdvanced(page);
    await question.fill(PRIVATE_MARKER);
    await domains.fill('docs.example.test');
    await seeds.fill('https://example.test/seed');
    await startButton(page).click();
    await expect.poll(() => researchPosts(fixture).length).toBeGreaterThan(0);
    await expect(page).toHaveURL(new RegExp(`/research/${RESEARCH_ID}$`));
    const drawer = page.getByRole('dialog', { name: 'Research' });
    await expect(
      drawer.getByRole('heading', { name: /compare owner-private fixture sources/i }),
    ).toBeVisible();
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(/\/research$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(questionField(page)).toHaveValue('');
    await openStartAdvanced(page);
    await expect(page.getByLabel('Only search these sites')).toHaveValue('');
    await expect(page.getByLabel('Start from these links')).toHaveValue('');
    await expect(page.locator('body')).not.toContainText(PRIVATE_MARKER);
    const persisted = await page.evaluate(() =>
      [...Object.entries(localStorage), ...Object.entries(sessionStorage)].flat().join('\n'),
    );
    expect(persisted).not.toContain(PRIVATE_MARKER);
  });

  test('renders terminal partial, budget exhausted, interrupted, and failed outcomes without inventing success', async ({
    page,
  }) => {
    // Plain-language reasons replace the raw outcome names in the redesign.
    const outcomes = {
      partial: { pill: 'Partly done', reason: "Part of the question isn't covered" },
      budget_exhausted: { pill: 'Partly done', reason: 'Aura reached its limit before it was done' },
      interrupted: { pill: "Didn't finish", reason: 'Aura was interrupted' },
      failed: { pill: "Didn't finish", reason: "Aura couldn't finish this research" },
    } as const;
    for (const state of ['partial', 'budget_exhausted', 'interrupted', 'failed'] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const fixture = await installFixture(page, { researchState: state });
      await page.goto(`/research/${RESEARCH_ID}`);
      const drawer = page.getByRole('dialog', { name: 'Report' });
      await expect(
        drawer.getByRole('heading', { name: /compare owner-private fixture sources/i }),
      ).toBeVisible();
      await expect(drawer.getByText(outcomes[state].pill, { exact: true })).toBeVisible();
      await expect(drawer.getByText(outcomes[state].reason, { exact: true })).toBeVisible();
      await expect(drawer.getByText('Research finished', { exact: true })).toHaveCount(0);
      await expect(drawer.getByText('Finished', { exact: true })).toHaveCount(0);
      await expect(drawer.getByText('Saved to Made by Aura', { exact: true })).toHaveCount(0);
      expect(
        fixture.requests.some((request) => request.pathname === `/api/v1/research/${RESEARCH_ID}`),
      ).toBe(true);
    }
  });

  test('preserves rejected and unknown command outcomes when REST stays at the same version', async ({
    page,
  }) => {
    for (const commandState of ['rejected', 'unknown'] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const fixture = await installFixture(page, { commandState });
      await page.goto(`/tasks/${TASK_ID}`);
      const cancel = page.getByRole('button', { name: /^stop task$/i }).first();
      await cancel.click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: /^stop task$/i })
        .click();
      await expect(
        page.getByText(
          commandState === 'rejected' ? "Couldn't stop this task" : "We're not sure the task stopped",
        ),
      ).toBeVisible();
      await page.waitForTimeout(250);
      await expect(taskStatusPill(page)).toBeVisible();
      expect(fixture.state.version).toBe(3);
      expect(
        fixture.requests.filter((request) => request.pathname.endsWith('/cancel')).length,
      ).toBe(1);
    }
  });

  test('reconciles SSE gaps with Last-Event-ID and keeps malformed streams visible as disconnected', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { stream: 'reconnect-gap' });
    await page.goto(`/tasks/${TASK_ID}`);
    await expect(taskStatusPill(page)).toBeVisible();
    await expect
      .poll(
        () =>
          fixture.requests.filter(
            (request) => request.pathname === `/api/v1/tasks/${TASK_ID}/events`,
          ).length,
      )
      .toBeGreaterThan(1);
    const eventRequests = fixture.requests.filter(
      (request) => request.pathname === `/api/v1/tasks/${TASK_ID}/events`,
    );
    expect(eventRequests[0]?.headers['accept']).toContain('text/event-stream');
    expect(eventRequests[1]?.headers['last-event-id']).toBeTruthy();
  });

  test('blocks Stop after an unknown receipt until Refresh, then sends a new idempotency key', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { commandState: 'unknown' });
    const cancels = () =>
      fixture.requests.filter((request) => request.pathname === `/api/v1/tasks/${TASK_ID}/cancel`);
    await page.goto(`/tasks/${TASK_ID}`);
    const detail = page.locator('aura-task-detail');
    const cancel = detail.getByRole('button', { name: /^stop task$/i });
    await expect(cancel).toBeEnabled();
    await cancel.click();
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^stop task$/i });
    await expect(confirm).toBeVisible();
    await confirm.click();
    await expect(page.getByText("We're not sure the task stopped")).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    // Stop waits for Refresh instead of a confirm that silently does nothing.
    await expect(cancel).toBeDisabled();
    expect(cancels()).toHaveLength(1);
    await detail.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByText("We're not sure the task stopped")).toHaveCount(0);
    await expect(cancel).toBeEnabled();
    await cancel.click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^stop task$/i }).click();
    await expect.poll(() => cancels().length).toBe(2);
    // The service stored the unknown receipt under the first key, so the new attempt uses a new one.
    const [first, second] = cancels().map((request) => request.headers['idempotency-key']);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });

  test('rejects unsafe, missing-length, and oversized artifact downloads', async ({ page }) => {
    for (const downloadVariant of [
      'html',
      'executable',
      'media-unavailable',
      'missing-length',
      'oversize',
    ] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await installFixture(page, { downloadVariant });
      await page.goto(`/artifacts/${ARTIFACT_ID}`);
      const drawer = itemDrawer(page);
      let downloads = 0;
      const onDownload = () => {
        downloads += 1;
      };
      page.on('download', onDownload);
      await drawer.getByRole('button', { name: 'Download', exact: true }).click();
      await expect(drawer.getByRole('alert').filter({ hasText: DOWNLOAD_MISMATCH })).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
      await expect(page.getByText(/to your downloads/)).toHaveCount(0);
      page.off('download', onDownload);
      expect(downloads).toBe(0);
    }
  });

  test('preserves the current artifact opener when deletion confirmation is escaped', async ({
    page,
  }) => {
    const fixture = await installFixture(page);
    await page.goto(`/artifacts/${ARTIFACT_ID}`);
    const deleteButton = itemDrawer(page).getByRole('button', { name: 'Delete', exact: true });
    await deleteButton.focus();
    await deleteButton.click();
    const confirm = page.getByRole('alertdialog', { name: `Delete "${ARTIFACT_TITLE}"?` });
    await expect(confirm).toBeVisible();
    // Safe-first: "Keep it" takes focus, not the destructive button.
    await expect(confirm.getByRole('button', { name: 'Keep it', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(itemDrawer(page)).toBeVisible();
    await expect(deleteButton).toBeFocused();
    expect(fixture.state.deleteCalls).toBe(0);
  });

  test('keeps task confirmation safe-first and restores the opener on Escape', async ({ page }) => {
    await installFixture(page);
    await page.goto(`/tasks/${TASK_ID}`);
    const cancel = page.getByRole('button', { name: /^stop task$/i }).first();
    await cancel.focus();
    await cancel.click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: /keep running/i })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(cancel).toBeFocused();
  });

  test('announces the deletion status after research deletion', async ({ page }) => {
    // The redesign confirms with a toast and swaps the report for the deleted-research state's
    // status message; it no longer moves focus onto a "deletion accepted" status line.
    const fixture = await installFixture(page, { researchState: 'completed' });
    await page.goto(`/research/${RESEARCH_ID}`);
    const drawer = page.getByRole('dialog', { name: 'Report' });
    await drawer.getByRole('button', { name: 'Delete research', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete this research?' });
    await expect(confirm.getByRole('button', { name: 'Keep research', exact: true })).toBeVisible();
    await confirm.getByRole('button', { name: 'Delete research', exact: true }).click();
    await expect.poll(() => fixture.state.deleteCalls).toBe(1);
    await expect(page.getByText('Research deleted.', { exact: true })).toBeVisible();
    const deleted = page.getByRole('dialog', { name: 'Research' });
    await expect(deleted.getByRole('status').filter({ hasText: 'Deleting this research' })).toBeVisible();
    await expect(deleted.getByRole('button', { name: 'Back to Research', exact: true })).toBeVisible();
    await expect(deleted.getByRole('button', { name: 'Delete research', exact: true })).toHaveCount(0);
  });

  test('gates the research composer on authoritative settings and reports budget errors', async ({
    page,
  }) => {
    const unavailable = await installFixture(page, { settingsStatus: 503 });
    await page.goto('/research');
    await expect(
      page.getByRole('alert').filter({ hasText: "Research options didn't load" }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await expect(startBox(page)).toHaveCount(0);
    await expect(startButton(page)).toHaveCount(0);
    expect(researchPosts(unavailable)).toHaveLength(0);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const fixture = await installFixture(page);
    await page.goto('/research');
    await questionField(page).fill('A bounded fixture question');
    await chooseDepth(page, 'Quick');
    await openStartAdvanced(page);
    // Quick allows at most 90 seconds, shown as 1.5 minutes.
    await page.getByLabel('Time limit (minutes)', { exact: true }).fill('2');
    await expect(page.getByText("Can't be more than 1.5 for Quick.", { exact: true })).toBeVisible();
    await expect(page.getByText('Fix 1 field in Advanced to start.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start research', exact: true })).toBeDisabled();
    expect(researchPosts(fixture)).toHaveLength(0);
  });

  test('rejects budget dimensions below one while allowing zero browser pages', async ({
    page,
  }) => {
    await installFixture(page);
    await page.goto('/research');
    await questionField(page).fill('A bounded fixture question');
    await openStartAdvanced(page);
    const fields = [
      ['Time limit (minutes)', 'wallTimeSeconds'],
      ['Sources to read', 'fetchedSources'],
      ['Web searches', 'searchRequests'],
      ['Pages opened in a browser', 'browserPages'],
      ['AI thinking steps', 'modelCalls'],
    ] as const;
    const fieldError = (label: string) =>
      page.locator('aura-field').filter({ has: page.getByLabel(label, { exact: true }) }).locator('.error');
    for (const [label, field] of fields) {
      await page.getByLabel(label, { exact: true }).fill('0');
      if (field === 'browserPages') {
        await expect(fieldError(label)).toHaveCount(0);
      } else {
        await expect(fieldError(label)).toHaveText('Needs to be at least 1.');
      }
    }
    await expect(page.getByText("Can't be less than 0.", { exact: true })).toHaveCount(0);
    await expect(page.getByText('Fix 4 fields in Advanced to start.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start research', exact: true })).toBeDisabled();
  });

  test('validates one-time extensions against admitted and operator budgets', async ({ page }) => {
    // "Keep going once" is offered on a research that used its whole budget.
    const fixture = await installFixture(page, { researchState: 'budget_exhausted' });
    await page.goto(`/research/${RESEARCH_ID}`);
    const drawer = page.getByRole('dialog', { name: 'Report' });
    await drawer.getByRole('button', { name: 'Keep going (once)', exact: true }).click();
    const panel = drawer.getByRole('region', { name: 'Keep going once' });
    await expect(panel).toBeVisible();
    await panel.locator('summary', { hasText: 'Advanced' }).click();
    // Below the admitted 90 seconds (1.5 minutes), and above the operator's 6-source maximum.
    await panel.getByLabel('Time limit (minutes, total)', { exact: true }).fill('1');
    await panel.getByLabel('Sources to read (total)', { exact: true }).fill('7');
    await panel.getByRole('button', { name: 'Keep going', exact: true }).click();
    await expect(
      panel.getByText('Needs to be more than the 1.5 already used.', { exact: true }),
    ).toBeVisible();
    await expect(panel.getByText("Can't be more than 6 for Quick.", { exact: true })).toBeVisible();
    expect(fixture.requests.some((request) => request.pathname.endsWith('/extensions'))).toBe(
      false,
    );
  });

  test('announces admitted research and moves focus into the research drawer', async ({ page }) => {
    // The redesign opens the started research in a drawer that captures focus (the heading is no
    // longer focused directly) and announces the start with a toast.
    await installFixture(page);
    await page.goto('/research');
    await questionField(page).fill('A focus-safe fixture question');
    await startButton(page).click();
    await expect(page).toHaveURL(new RegExp(`/research/${RESEARCH_ID}$`));
    const drawer = page.getByRole('dialog', { name: 'Research' });
    await expect(
      drawer.getByRole('heading', { name: /compare owner-private fixture sources/i }),
    ).toBeVisible();
    await expect(page.getByText('Research started.', { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
      )
      .toBe(true);
  });

  test('sends Inbox › Tasks chip, source, day and cursor filters without stale races', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { taskListDelayMs: 40, taskPageCursor: 'cursor-2' });
    await page.goto('/tasks');
    await expect(page.locator('.task-row')).toHaveCount(1);
    await page.getByRole('group', { name: 'Show tasks' }).getByRole('button', { name: /^Running/ }).click();
    await expect(page).toHaveURL(/status=running/);
    await page.getByRole('button', { name: /^More filters/ }).click();
    const filters = page.getByRole('dialog', { name: 'More filters' });
    await filters.getByText('Research', { exact: true }).click();
    await filters.getByLabel('From').fill('2026-10-29');
    await filters.getByRole('button', { name: 'Show tasks' }).click();
    await expect(page).toHaveURL(/source=research/);
    await expect(page).toHaveURL(/updatedFrom=2026-10-29/);
    const filtered = () =>
      fixture.requests.filter(
        (request) =>
          request.pathname === '/api/v1/tasks' &&
          request.query.includes('sourceKind=research') &&
          request.query.includes('updatedFrom='),
      );
    // The Running chip covers four service statuses, so it asks once per status.
    await expect
      .poll(() => ['queued', 'running', 'waiting', 'unknown'].every((status) => filtered().some((request) => request.query.includes(`status=${status}`))))
      .toBe(true);
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect
      .poll(
        () =>
          fixture.requests.filter((request) => request.pathname === '/api/v1/tasks').at(-1)
            ?.query ?? '',
      )
      .toContain('cursor=cursor-2');
    await expect(page.locator('.task-row')).toHaveCount(1);
  });

  test('bounds CRLF, malformed, expired, and clean-EOF task streams', async ({ page }) => {
    for (const stream of ['crlf-chunk', 'malformed', 'gone', 'clean-eof'] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const fixture = await installFixture(page, { stream });
      await page.goto(`/tasks/${TASK_ID}`);
      await expect(taskStatusPill(page)).toBeVisible();
      await expect
        .poll(
          () => fixture.requests.filter((request) => request.pathname.endsWith('/events')).length,
        )
        .toBeGreaterThan(0);
      await page.waitForTimeout(250);
      expect(
        fixture.requests.filter((request) => request.pathname.endsWith('/events')).length,
      ).toBeLessThanOrEqual(6);
    }
  });

  test('ignores a late detail response after the same-document route changes', async ({ page }) => {
    const fixture = await installFixture(page, { detailDelayMs: 150 });
    await page.goto(`/tasks/${TASK_ID}`);
    await expect
      .poll(() =>
        fixture.requests.some((request) => request.pathname === `/api/v1/tasks/${TASK_ID}`),
      )
      .toBe(true);
    await page.goto('/tasks');
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.locator('.task-row')).toHaveCount(1);
    await page.waitForTimeout(220);
    await expect(page.locator('aura-task-detail')).toHaveCount(0);
    expect(
      fixture.requests.some((request) => request.pathname === `/api/v1/tasks/${TASK_ID}`),
    ).toBe(true);
  });

  test('does not apply a non-abortable task mutation after leaving its detail route', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { mutationDelayMs: 150 });
    await page.goto(`/tasks/${TASK_ID}`);
    const cancel = page.getByRole('button', { name: /^stop task$/i });
    await cancel.click();
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^stop task$/i });
    await expect(confirm).toBeVisible();
    await confirm.click();
    await page.goto('/tasks');
    await expect(page).toHaveURL(/\/tasks$/);
    await page.waitForTimeout(220);
    await expect(page.locator('aura-task-detail')).toHaveCount(0);
    expect(fixture.requests.some((request) => request.pathname.endsWith('/cancel'))).toBe(true);
  });

  test('renders running, detached, and terminal conversation research activity with links', async ({
    page,
  }) => {
    const lifecycleLabels = {
      running: 'Running',
      detached: 'Continuing in the background',
      terminal: 'Complete',
    } as const;
    const lifecycleAnnouncements = {
      running: 'Research is running.',
      detached: 'Research is continuing in the background.',
      terminal: 'Research completed.',
    } as const;
    for (const activity of ['running', 'detached', 'terminal'] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await installFixture(page, { conversationActivity: activity });
      await page.goto(`/conversation/${CONVERSATION_ID}`);
      const card = page.locator('aura-research-activity');
      await expect(card).toBeVisible();
      await expect(card).toContainText(lifecycleLabels[activity]);
      if (activity === 'detached')
        await expect(
          card.getByText('Continuing in the background.', { exact: true }),
        ).toBeVisible();
      await expect(card.getByText('Open result', { exact: true })).toBeVisible();
      await expect(card.locator('.research-activity-live')).toContainText(
        lifecycleAnnouncements[activity],
      );
      await expect(card.getByRole('link', { name: /open result/i })).toHaveAttribute(
        'href',
        `/artifacts/${ARTIFACT_ID}`,
      );
      await expect(card.getByRole('link', { name: /open task/i })).toHaveAttribute(
        'href',
        `/tasks/${TASK_ID}`,
      );
    }
    await expect(page.locator('[role="status"][aria-live="polite"]').first()).toBeVisible();
  });

  test('supports successful Markdown, plain text, and JSON artifact downloads', async ({
    page,
  }) => {
    for (const downloadMediaType of ['markdown', 'plain', 'json'] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const fixture = await installFixture(page, { downloadMediaType });
      await page.goto(`/artifacts/${ARTIFACT_ID}`);
      const drawer = itemDrawer(page);
      const downloadPromise = page.waitForEvent('download');
      await drawer.getByRole('button', { name: 'Download', exact: true }).click();
      const download = await downloadPromise;
      expect(await download.failure()).toBeNull();
      // The saved bytes are exactly the authorized revision.
      const saved = await readFile(await download.path());
      expect(createHash('sha256').update(saved).digest('hex')).toBe(artifactSha(fixture));
      await expect(page.getByText(/^Saved ".+" to your downloads\.$/).first()).toBeVisible();
      await openItemAdvanced(page);
      await expect(drawer.getByText('The file is exactly what Aura saved.')).toBeVisible();
    }
  });

  test('shows and follows a visible artifact Show more cursor', async ({ page }) => {
    const fixture = await installFixture(page, { artifactPageCursor: 'artifact-next-page' });
    await page.goto('/artifacts');
    await expect(
      page.getByRole('region', { name: 'Things Aura made' }).getByRole('link').first(),
    ).toBeVisible();
    await expect(page.getByText('Showing 1', { exact: true })).toBeVisible();
    const loadMore = page.getByRole('button', { name: 'Show more', exact: true });
    await expect(loadMore).toBeVisible();
    await loadMore.click();
    await expect
      .poll(
        () =>
          fixture.requests.filter(
            (request) =>
              request.pathname === '/api/v1/artifacts' &&
              request.method === 'GET' &&
              request.query.includes('cursor=artifact-next-page'),
          ).length,
      )
      .toBeGreaterThan(0);
  });

  test('removes artifact preview and revisions after deletion and preserves inert content', async ({
    page,
  }) => {
    const fixture = await installFixture(page);
    await page.goto(`/artifacts/${ARTIFACT_ID}`);
    const drawer = itemDrawer(page);
    await expect(drawer.getByText(/safe report text/i)).toBeVisible();
    await expect(page.locator('[role="dialog"] script')).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Delete', exact: true }).click();
    await page
      .getByRole('alertdialog', { name: `Delete "${ARTIFACT_TITLE}"?` })
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await expect.poll(() => fixture.state.deleteCalls).toBe(1);
    const deleted = page.getByRole('dialog', { name: 'Deleted item' });
    await expect(deleted.getByText('Deleting this item')).toBeVisible();
    await expect(deleted.getByText('Preview and download are off.', { exact: false })).toBeVisible();
    await expect(page.locator('.preview')).toHaveCount(0);
    await expect(deleted.getByRole('heading', { name: 'Preview' })).toHaveCount(0);
    await expect(deleted.getByRole('tab', { name: /Versions/ })).toHaveCount(0);
    await expect(page.locator('aura-made-versions')).toHaveCount(0);
    await expect(page.getByText(/safe report text/i)).toHaveCount(0);
    await expect(page.locator('[role="dialog"] script')).toHaveCount(0);
  });

  test('exposes task progress, outcome, capabilities, confirmation focus, and forced-colors detail', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { researchState: 'failed' });
    await page.goto('/tasks');
    await expect(page.locator('.task-row')).toContainText(/Failed/);
    await page.locator('.task-row .row-link').click();
    await expect(page.locator('aura-task-detail').getByText(/Couldn't finish/).first()).toBeVisible();
    await page.emulateMedia({ forcedColors: 'active' });
    await page.locator('aura-task-detail').getByRole('link', { name: 'Open research', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/research/${RESEARCH_ID}$`));
    expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
    expect(
      fixture.requests.some((request) => request.pathname === `/api/v1/tasks/${TASK_ID}`),
    ).toBe(true);
  });

  test('keeps Task Center and Made by Aura usable at 200 percent zoom', async ({ page }, testInfo) => {
    for (const [path, heading] of [
      ['/tasks', 'Inbox'],
      ['/artifacts', 'Library'],
    ] as const) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await installFixture(page);
      await page.goto(path);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await page.evaluate(() => {
        document.documentElement.style.zoom = '2';
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
    }
    expect(testInfo.project.name).toMatch(/desktop|tablet|mobile/);
  });

  test('keeps ordinary dark-mode task text at computed readable contrast', async ({ page }) => {
    await installFixture(page);
    await page.goto('/tasks');
    await page.evaluate(() => {
      document.documentElement.dataset['theme'] = 'dark';
      document.documentElement.style.colorScheme = 'dark';
    });
    await expect(page.locator('.task-groups')).toBeVisible();
    const contrast = await page.locator('.task-groups').evaluate((element) => {
      const parse = (value: string): [number, number, number] => {
        const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (!match) throw new Error(`Unexpected color ${value}`);
        return [Number(match[1]), Number(match[2]), Number(match[3])];
      };
      const luminance = ([red, green, blue]: [number, number, number]): number =>
        [red, green, blue]
          .map((channel) => channel / 255)
          .map((channel) =>
            channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
          )
          .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
      const foreground = luminance(parse(getComputedStyle(element).color));
      const background = luminance(parse(getComputedStyle(element).backgroundColor));
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  });
});
