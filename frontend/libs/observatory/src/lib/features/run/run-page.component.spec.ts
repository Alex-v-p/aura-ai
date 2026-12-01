import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OBSERVATORY_GATEWAY } from '../../observatory-gateway';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRunContext } from './run-context';
import { ObsRunDetailsTabComponent } from './run-details-tab.component';
import { ObsRunPageComponent } from './run-page.component';
import { ObsRunStepsTabComponent } from './run-steps-tab.component';
import { ObsRunSummaryTabComponent } from './run-summary-tab.component';
import { RUN_ID, runDetail, runInspection, runLog, runSummary, runTrace } from './run.fixtures';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

type Overrides = Partial<Record<string, (input: unknown) => unknown>>;

function gatewayFake(overrides: Overrides = {}) {
  const handlers: Record<string, (input: unknown) => unknown> = {
    getRun: () => runDetail(),
    getRunInspection: () => runInspection(),
    getTrace: () => runTrace(),
    getRunLog: () => runLog(),
    getRunEvidence: () => new Blob(['p'.repeat(1228)], { type: 'text/plain' }),
    deleteRunEvidence: () => ({ schemaVersion: 1, deletionId: 'd-1', runId: RUN_ID, status: 'completed', requestedAt: '2026-11-26T10:50:00.000Z', completedAt: '2026-11-26T10:50:01.000Z', deletedEvidenceCount: 3, auditMode: 'content_free', failureCode: null }),
    ...overrides,
  };
  const execute = vi.fn(async (operation: string, input: unknown) => {
    const handler = handlers[operation];
    if (!handler) throw new Error(`Observatory request failed (501) ${operation}`);
    return handler(input);
  });
  return { execute, ensureSession: vi.fn(async () => undefined), reconnectLive: vi.fn(), disconnectLive: vi.fn(), disconnectEvaluationLive: vi.fn() };
}

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }
  await fixture.whenStable();
  fixture.detectChanges();
}

function configure(overrides: Overrides = {}) {
  const gateway = gatewayFake(overrides);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: OBSERVATORY_GATEWAY, useValue: gateway }] });
  return gateway;
}

/** Tabs read ObsRunContext, which the run page provides; this host plays that role. */
@Component({
  standalone: true,
  imports: [ObsRunSummaryTabComponent, ObsRunStepsTabComponent, ObsRunDetailsTabComponent],
  providers: [ObsRunContext],
  template: `
    <obs-run-summary-tab />
    <obs-run-steps-tab />
    <obs-run-details-tab />
  `,
})
class TabsHostComponent {}

async function renderTabs(overrides: Overrides = {}) {
  const gateway = configure(overrides);
  const fixture = TestBed.createComponent(TabsHostComponent);
  document.body.appendChild(fixture.nativeElement);
  const ctx = fixture.debugElement.injector.get(ObsRunContext);
  const store = TestBed.inject(ObservatoryStore);
  ctx.setRunId(RUN_ID);
  await Promise.all([store.openRun(RUN_ID), ctx.loadLog()]);
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement, gateway, store, ctx };
}

describe('ObsRunPageComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('loads the run and shows the headline, status, tabs and Compare with a good run', async () => {
    const gateway = configure();
    const store = TestBed.inject(ObservatoryStore);
    store.snapshot.update((value) => ({ ...value, runs: { items: [runSummary()], nextCursor: null, snapshotAt: '2026-11-26T11:00:00.000Z', latestObservationId: null } }));
    const fixture = TestBed.createComponent(ObsRunPageComponent);
    fixture.componentRef.setInput('runId', RUN_ID);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(gateway.execute).toHaveBeenCalledWith('getRun', expect.objectContaining({ path: { run_id: RUN_ID } }), expect.anything());
    expect(gateway.execute).toHaveBeenCalledWith('getRunLog', expect.objectContaining({ path: { run_id: RUN_ID }, query: { limit: 200 } }), expect.anything());
    expect(root.querySelector('h1')?.textContent).toContain('Run failed: the model took too long to reply');
    expect(root.querySelector('aura-pill')?.textContent).toContain('Failed');
    const tabs = [...root.querySelectorAll('aura-tabs a')].map((link) => link.textContent?.trim());
    expect(tabs).toEqual(['What happened', 'Steps', 'Details']);
    const compare = [...root.querySelectorAll('a')].find((link) => link.textContent?.includes('Compare with a good run'));
    expect(compare?.getAttribute('href')).toBe(`/more/compare?left=${RUN_ID}&right=${runSummary().runId}`);
    expect(root.querySelector('a[href="/problems"]')?.textContent).toContain('Problems');
    fixture.destroy();
  });

  it('shows "We can\'t find this run" when the run is unknown', async () => {
    const notFound = () => { throw new Error('Observatory request failed (404)'); };
    configure({ getRun: notFound, getRunInspection: notFound, getRunLog: notFound });
    const fixture = TestBed.createComponent(ObsRunPageComponent);
    fixture.componentRef.setInput('runId', 'missing-run');
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toContain("We can't find this run");
    expect(root.textContent).toContain('old runs are removed by');
    expect(root.querySelector('a[href="/more/storage"]')?.textContent).toContain('Storage and cleanup');
    expect(root.querySelector('a[href="/problems"]')?.textContent).toContain('Back to Problems');
    expect(root.querySelector('a[href="/problems/all"]')?.textContent).toContain('Browse runs');
    expect(root.querySelector('details summary')?.textContent).toContain('Technical details');
    fixture.destroy();
  });
});

describe('run tabs', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('tells what happened and where it went wrong', async () => {
    const { root } = await renderTabs();
    const summary = root.querySelector('obs-run-summary-tab') as HTMLElement;
    expect(summary.textContent).toContain('The model took too long to reply.');
    expect(summary.textContent).toContain('Where it went wrong');
    expect(summary.textContent).toContain('Writing the answer');
    expect(summary.textContent).toContain('qwen3:8b');
    expect(summary.textContent).toContain('No recent good run with the same model and part of Aura.');
  });

  it('lists the steps with the failing step open and says what Aura kept', async () => {
    const { root } = await renderTabs();
    const steps = root.querySelector('obs-run-steps-tab') as HTMLElement;
    const stages = [...steps.querySelectorAll('details.stage')] as HTMLDetailsElement[];
    expect(stages.map((stage) => stage.querySelector('.label')?.textContent?.trim())).toEqual(['Got the request', 'Found context', 'Built the prompt', 'Writing the answer', 'Saved the chat']);
    expect(stages.filter((stage) => stage.open).map((stage) => stage.querySelector('.label')?.textContent?.trim())).toEqual(['Writing the answer']);
    expect(steps.textContent).toContain('Failed here');
    expect(steps.textContent).toContain('Some steps were only partly recorded: it arrived late, it got lost on the way.');
    expect(steps.textContent).toContain('What Aura kept from this run');
    expect(steps.textContent).toContain('Kept (2)');
    expect(steps.textContent).toContain('Not in this run');
  });

  it('fetches captured content only when the owner opens a kept item', async () => {
    const { fixture, root, gateway } = await renderTabs();
    const allSteps = root.querySelector('details.all-steps') as HTMLDetailsElement;
    allSteps.open = true;
    fixture.detectChanges();
    expect(gateway.execute.mock.calls.filter(([operation]) => operation === 'getRunEvidence')).toHaveLength(0);
    const items = [...root.querySelectorAll('details.evidence-item')] as HTMLDetailsElement[];
    const dropped = items.find((item) => item.textContent?.includes('The answer')) as HTMLDetailsElement;
    dropped.open = true;
    dropped.dispatchEvent(new Event('toggle'));
    await settle(fixture);
    expect(gateway.execute.mock.calls.filter(([operation]) => operation === 'getRunEvidence')).toHaveLength(0);
    expect(dropped.textContent).toContain('Lost before it was stored: it got lost on the way.');
    const prompt = items.find((item) => item.textContent?.includes('Prompt text')) as HTMLDetailsElement;
    prompt.open = true;
    prompt.dispatchEvent(new Event('toggle'));
    await settle(fixture);
    // jsdom also fires its own toggle event, so count the items fetched, not the calls.
    const fetched = new Set(gateway.execute.mock.calls
      .filter(([operation]) => operation === 'getRunEvidence')
      .map(([, input]) => {
        const { path } = input as { path: { run_id: string; evidence_id: string } };
        return `${path.run_id}/${path.evidence_id}`;
      }));
    expect([...fetched]).toEqual([`${RUN_ID}/e0000000-0000-4000-8000-000000000001`]);
    expect(prompt.querySelector('pre')?.textContent).toBe('p'.repeat(1228));
    expect(prompt.textContent).toContain('Links and code in it never run.');
    const pdf = items.find((item) => item.textContent?.includes('Attached file')) as HTMLDetailsElement;
    expect(pdf.querySelector('.meta')?.getAttribute('title')).toBe('application/pdf · 482,113 bytes');
  });

  it('closes captured content when Show all steps closes', async () => {
    const { fixture, root, store } = await renderTabs();
    const allSteps = root.querySelector('details.all-steps') as HTMLDetailsElement;
    allSteps.open = true;
    fixture.detectChanges();
    const prompt = [...root.querySelectorAll('details.evidence-item')].find((item) => item.textContent?.includes('Prompt text')) as HTMLDetailsElement;
    prompt.open = true;
    prompt.dispatchEvent(new Event('toggle'));
    await settle(fixture);
    expect(store.selectedRunEvidence()).not.toBeNull();
    allSteps.open = false;
    allSteps.dispatchEvent(new Event('toggle'));
    await settle(fixture);
    expect(prompt.open).toBe(false);
    expect(store.selectedRunEvidence()).toBeNull();
  });

  it('deletes captured content through the confirmation dialog', async () => {
    const { fixture, root, gateway } = await renderTabs();
    (root.querySelector('details.all-steps') as HTMLDetailsElement).open = true;
    fixture.detectChanges();
    const deleteButton = [...root.querySelectorAll('obs-run-all-steps button')].find((button) => button.textContent?.includes('Delete captured content')) as HTMLButtonElement;
    deleteButton.click();
    await settle(fixture);
    const dialog = root.querySelector('obs-run-delete-evidence-dialog dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('Delete the captured content of this run?');
    expect(dialog.textContent).toContain('Removed: 3 kept items');
    expect(gateway.execute.mock.calls.some(([operation]) => operation === 'deleteRunEvidence')).toBe(false);
    const confirm = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.includes('Delete captured content')) as HTMLButtonElement;
    confirm.click();
    await settle(fixture);
    const deletion = gateway.execute.mock.calls.find(([operation]) => operation === 'deleteRunEvidence');
    expect(deletion?.[1]).toMatchObject({ path: { run_id: RUN_ID }, headers: { 'X-Observatory-Confirmation': 'DELETE_RUN_EVIDENCE' } });
  });

  it('shows details, the log, and the advanced records', async () => {
    const { root } = await renderTabs();
    const details = root.querySelector('obs-run-details-tab') as HTMLElement;
    expect(details.textContent).toContain('home-2026-11-24');
    expect(details.textContent).toContain('6 records, 1 partly recorded');
    expect(details.textContent).toContain('What happened:');
    expect(details.textContent).toContain('aura.model · model.generate');
    expect(details.textContent).toContain('model_timeout');
    expect(details.textContent).toContain(RUN_ID);
    expect(details.textContent).toContain('4 (3 kept, 1 not kept)');
    expect(details.textContent).toContain('Recorded phases');
    expect(details.textContent).toContain('Background work after the answer');
    expect(details.textContent).toContain('Raw step tree (spans)');
    expect(details.textContent).toContain('partial / missing parent');
  });

  it('says logs are not collected yet when the log is empty', async () => {
    const { root } = await renderTabs({ getRunLog: () => runLog({ failure: null, events: [], eventCount: 0 }) });
    const details = root.querySelector('obs-run-details-tab') as HTMLElement;
    expect(details.textContent).toContain('Not collected yet');
    expect(details.textContent).toContain("Needs backend work: Aura doesn't send log lines to the Observatory yet.");
  });

  it('says the steps could not load when the inspection is missing', async () => {
    const { root } = await renderTabs({ getRunInspection: () => { throw new Error('Observatory request failed (503)'); } });
    const steps = root.querySelector('obs-run-steps-tab') as HTMLElement;
    expect(steps.textContent).toContain("Couldn't load the steps");
  });

  it('links to Replay this chat only when the run log names its chat', async () => {
    const chatId = 'c0a1b2c3-d4e5-4f60-8a1b-2c3d4e5f6a70';
    const withChat = await renderTabs({ getRunLog: () => runLog({ conversationId: chatId }) });
    const link = [...withChat.root.querySelectorAll('obs-run-summary-tab a')].find((a) => a.textContent?.includes('Replay this chat'));
    expect(link?.getAttribute('href')).toBe(`/more/replay/${chatId}?run=${RUN_ID}`);
    withChat.fixture.destroy();
    TestBed.resetTestingModule();

    const withoutChat = await renderTabs({ getRunLog: () => runLog({ conversationId: null }) });
    expect(withoutChat.root.querySelector('obs-run-summary-tab')?.textContent).not.toContain('Replay this chat');
  });
});
