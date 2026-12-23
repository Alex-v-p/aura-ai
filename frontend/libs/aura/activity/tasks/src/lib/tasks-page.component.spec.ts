import { readFileSync } from 'node:fs';
import { signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router, type ParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DurableTaskDetail, DurableTaskSummary, TaskNormalizedStatus } from '@aura/aura-api-client';
import { InboxHubTabs } from '@aura/aura/governance/approvals';
import { AuraToastService } from '@aura/shared/ui';
import { TasksApiError } from './tasks-api';
import { TASKS_API, type TasksApi } from './tasks-models';
import { TasksPageComponent } from './tasks-page.component';

vi.mock('@aura/aura/governance/approvals', () => ({ InboxHubTabs: class InboxHubTabs {}, INBOX_TITLE: 'Inbox', INBOX_DESCRIPTION: 'Inbox description', INBOX_TABS_LABEL: 'Inbox sections' }));

const template = readFileSync('libs/aura/activity/tasks/src/lib/tasks-page.component.html', 'utf8');
const styles = readFileSync('libs/aura/activity/tasks/src/lib/tasks-page.component.css', 'utf8');
const RESEARCH = '11111111-1111-4111-8111-111111111111';
const TASK = '22222222-2222-4222-8222-222222222222';
const FILE_TASK = '33333333-3333-4333-8333-333333333333';
const now = new Date().toISOString();

function summary(id: string, status: TaskNormalizedStatus, patch: Partial<DurableTaskSummary> = {}): DurableTaskSummary {
  return { id, sourceKind: 'research', sourceId: RESEARCH, sourceVersion: 3, status, sourceStatus: status, sourceOutcome: null, stage: status === 'running' ? 'fetching' : null, progress: status === 'running' ? .6 : null, capabilities: { canCancel: status === 'running', canRetry: status === 'failed', hasSourceDetail: true }, routeKey: 'research_detail', createdAt: now, updatedAt: now, ...patch };
}
function detail(patch: Partial<DurableTaskDetail> = {}): DurableTaskDetail {
  return { ...summary(TASK, 'running'), displayLabel: 'Best e-bikes under €2,000', failureClass: null, recoveryAction: null, artifactRefs: [], ...patch };
}
const failedFile = summary(FILE_TASK, 'failed', { sourceKind: 'document_processing', routeKey: 'document_detail', sourceOutcome: 'encrypted_pdf', stage: 'failed' });
const defaultRows = [summary(TASK, 'running'), failedFile, summary('44444444-4444-4444-8444-444444444444', 'completed')];

function fakeApi(rows: DurableTaskSummary[] = defaultRows, task: DurableTaskDetail | Error = detail()): TasksApi {
  return {
    clearSession: vi.fn(),
    list: vi.fn(async (query) => ({ items: rows.filter((row) => !query?.status || row.status === query.status), nextCursor: null })),
    get: vi.fn(async () => { if (task instanceof Error) throw task; return task; }),
    cancel: vi.fn(async (id: string) => ({ taskId: id, command: 'cancel' as const, state: 'accepted' as const, sourceVersion: 4 })),
    retry: vi.fn(async (id: string) => ({ taskId: id, command: 'retry' as const, state: 'accepted' as const, sourceVersion: 4 })),
    subscribe: vi.fn(() => () => undefined),
  };
}

const flush = async (fixture: ComponentFixture<unknown>): Promise<void> => { for (let i = 0; i < 8; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); } };
const text = (): string => document.body.textContent?.replace(/\s+/g, ' ') ?? '';
const button = (name: RegExp): HTMLButtonElement | undefined => [...document.body.querySelectorAll('button')].find((element) => name.test(element.textContent?.trim() ?? '') || name.test(element.getAttribute('aria-label') ?? '')) as HTMLButtonElement | undefined;

describe('TasksPageComponent (Inbox › Tasks)', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  async function render(api: TasksApi, options: { id?: string; query?: Record<string, string> } = {}) {
    const params = new BehaviorSubject<ParamMap>(convertToParamMap(options.id ? { id: options.id } : {}));
    const query = new BehaviorSubject<ParamMap>(convertToParamMap(options.query ?? {}));
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: query } },
      { provide: TASKS_API, useValue: api },
      { provide: InboxHubTabs, useValue: { tabs: signal([]) } },
    ] });
    TestBed.overrideComponent(TasksPageComponent, { set: { template, templateUrl: undefined, styleUrl: undefined, styles: [styles] } });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const toast = vi.spyOn(TestBed.inject(AuraToastService), 'show');
    const fixture = TestBed.createComponent(TasksPageComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await flush(fixture);
    return { fixture, navigate, toast, query };
  }

  it('shows the Inbox hub header and the list grouped Running · Failed · Done (TASK-01, INBOX-01)', async () => {
    await render(fakeApi());
    expect(document.querySelector('h1')?.textContent).toBe('Inbox');
    expect(text()).toContain('Running · 1');
    expect(text()).toContain('Failed · 1');
    expect(text()).toContain('Reading sources · step 3 of 5');
    expect(text()).toContain("Couldn't finish: the file is password-protected. Upload a copy without a password.");
    expect(text()).not.toContain('Task Center');
    expect(text()).not.toContain(RESEARCH);
    expect(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('60');
    expect(button(/^Stop Web research$/)).toBeTruthy();
    expect(button(/^Try again: File added /)?.className).toContain('variant-ghost');
    expect(document.querySelector(`a[href="/tasks/${TASK}"]`)).toBeTruthy();
  });

  it('puts status chips in the URL and hides Failed when nothing failed (TASK-02)', async () => {
    const { navigate } = await render(fakeApi([summary(TASK, 'running')]));
    expect(button(/^Failed/)).toBeUndefined();
    button(/^Running/)?.click();
    expect(navigate).toHaveBeenCalledWith(['/tasks'], { queryParams: { status: 'running' } });
  });

  it('loads one view per chip and shows its own empty state', async () => {
    const api = fakeApi([summary(TASK, 'running')]);
    await render(api, { query: { status: 'failed' } });
    expect(vi.mocked(api.list).mock.calls.map(([query]) => query?.status)).toEqual(['failed']);
    expect(text()).toContain('No failed tasks');
  });

  it('shows the list error with Try again (TASK-01 error)', async () => {
    const api = fakeApi();
    vi.mocked(api.list).mockRejectedValueOnce(new TasksApiError(500, "Aura couldn't load your tasks."));
    const { fixture } = await render(api);
    expect(text()).toContain("We couldn't load your tasks");
    expect(text()).toContain('Work already started keeps going. Nothing was lost.');
    button(/^Try again$/)?.click();
    await flush(fixture);
    expect(text()).toContain('Running · 1');
  });

  it('replaces the list with a sign-in prompt when signed out (TASK-12)', async () => {
    const api = fakeApi();
    vi.mocked(api.list).mockRejectedValueOnce(new TasksApiError(401, 'Signed out'));
    await render(api);
    expect(text()).toContain('Your session ended');
    expect(text()).toContain('Sign in again to see your tasks. Nothing was changed.');
    expect(button(/^Sign in again$/)).toBeTruthy();
  });

  it('applies More filters through the URL and blocks an inverted date range (TASK-03)', async () => {
    const { fixture, navigate } = await render(fakeApi());
    button(/^More filters/)?.click();
    fixture.detectChanges();
    const files = [...document.querySelectorAll<HTMLLabelElement>('label.choice')].find((label) => label.textContent?.includes('Files'));
    files?.querySelector('input')?.dispatchEvent(new Event('change'));
    const from = document.getElementById('task-updated-from') as HTMLInputElement;
    const to = document.getElementById('task-updated-to') as HTMLInputElement;
    from.value = '2026-11-01'; from.dispatchEvent(new Event('input'));
    to.value = '2026-10-20'; to.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(text()).toContain('The end date is before the start date.');
    expect(button(/^Show tasks$/)?.disabled).toBe(true);
    to.value = '2026-11-26'; to.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    button(/^Show tasks$/)?.click();
    expect(navigate).toHaveBeenCalledWith(['/tasks'], { queryParams: { source: 'document_processing', updatedFrom: '2026-11-01', updatedTo: '2026-11-26' } });
  });

  it('shows the filtered empty state with Clear filters', async () => {
    const api = fakeApi([]);
    const { navigate } = await render(api, { query: { source: 'document_processing', updatedFrom: '2026-11-01', updatedTo: '2026-11-26' } });
    expect(vi.mocked(api.list).mock.calls[0]?.[0]).toMatchObject({ sourceKind: 'document_processing' });
    expect(text()).toContain('From Files · updated 1–26 Nov');
    expect(text()).toContain('Nothing matches these filters');
    button(/^Clear filters$/)?.click();
    expect(navigate).toHaveBeenCalledWith(['/tasks'], { queryParams: {} });
  });

  it('opens the task in the drawer with plain steps, actions and a closed Advanced (TASK-05, TASK-06)', async () => {
    await render(fakeApi(), { id: TASK });
    const drawer = document.querySelector('aside[role="dialog"]');
    expect(drawer?.querySelector('h2')?.textContent).toBe('Best e-bikes under €2,000');
    expect(drawer?.textContent).toContain('Step 3 of 5');
    expect(drawer?.textContent).toContain('Reading sources');
    expect(drawer?.querySelector(`a[href="/research/${RESEARCH}"]`)?.textContent?.trim()).toBe('Open research');
    expect(drawer?.querySelector('details.advanced')?.hasAttribute('open')).toBe(false);
    expect(drawer?.textContent).toContain('Stopping keeps the sources already read.');
  });

  it('shows not found without a retry (TASK-13)', async () => {
    await render(fakeApi(defaultRows, new TasksApiError(404, 'Missing')), { id: TASK });
    expect(text()).toContain("We can't find this task");
    expect(text()).toContain('It may have been deleted, or the link is wrong.');
    expect(button(/^Back to Tasks$/)).toBeTruthy();
    expect(document.querySelector('aside[role="dialog"]')?.textContent).not.toContain('Try again');
  });

  it('shows the failure reason, fix steps and Upload a new copy first (TASK-09)', async () => {
    const failed = detail({ ...failedFile, displayLabel: 'Scan bike receipt.pdf', failureClass: 'encrypted_pdf' });
    await render(fakeApi(defaultRows, failed), { id: FILE_TASK });
    const drawer = document.querySelector('aside[role="dialog"]') as HTMLElement;
    expect(drawer.textContent).toContain("Couldn't finish: the file is password-protected");
    expect(drawer.querySelectorAll('.fix-steps li')).toHaveLength(2);
    const upload = drawer.querySelector('a[href="/documents"]');
    expect(upload?.className).toContain('variant-primary');
    expect(drawer.textContent).toContain('Trying again with the same file will fail again until the password is gone.');
  });

  it('asks before stopping, then stops and confirms with a toast (TASK-07)', async () => {
    const api = fakeApi();
    const { fixture, toast } = await render(api, { id: TASK });
    button(/^Stop task$/)?.click();
    fixture.detectChanges();
    expect(document.querySelector('dialog[open]')?.textContent).toContain('Stop this task?');
    expect(text()).toContain('Aura will stop researching "Best e-bikes under €2,000".');
    expect(button(/^Keep running$/)).toBeTruthy();
    const confirm = [...document.querySelectorAll('dialog button')].find((element) => element.textContent?.trim() === 'Stop task') as HTMLButtonElement;
    confirm.click();
    await flush(fixture);
    expect(api.cancel).toHaveBeenCalledWith(TASK, 3, expect.stringMatching(/^[0-9a-f]{32}$/), expect.anything());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/^(Task stopped\.|Stopping the task)/) }));
  });

  it('keeps the dialog open with a notice when stopping is refused', async () => {
    const api = fakeApi();
    vi.mocked(api.cancel).mockResolvedValueOnce({ taskId: TASK, command: 'cancel', state: 'rejected', sourceVersion: 3 });
    const { fixture } = await render(api, { id: TASK });
    button(/^Stop task$/)?.click();
    fixture.detectChanges();
    ([...document.querySelectorAll('dialog button')].find((element) => element.textContent?.trim() === 'Stop task') as HTMLButtonElement).click();
    await flush(fixture);
    expect(text()).toContain("Couldn't stop this task");
    expect(text()).toContain("It's still running. Try again in a moment.");
  });

  it('waits for Refresh after an unclear stop instead of silently doing nothing', async () => {
    const api = fakeApi();
    vi.mocked(api.cancel).mockResolvedValueOnce({ taskId: TASK, command: 'cancel', state: 'unknown', sourceVersion: 3 });
    const { fixture } = await render(api, { id: TASK });
    button(/^Stop task$/)?.click();
    fixture.detectChanges();
    ([...document.querySelectorAll('dialog button')].find((element) => element.textContent?.trim() === 'Stop task') as HTMLButtonElement).click();
    await flush(fixture);
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(text()).toContain("We're not sure the task stopped");
    const stop = [...document.querySelectorAll('aura-task-detail button')].find((element) => element.textContent?.trim() === 'Stop task') as HTMLButtonElement;
    expect(stop.disabled).toBe(true);
    expect(stop.getAttribute('aria-describedby')).toBe('task-command-blocked');
    button(/^Refresh$/)?.click();
    await flush(fixture);
    expect(text()).not.toContain("We're not sure the task stopped");
    expect(([...document.querySelectorAll('aura-task-detail button')].find((element) => element.textContent?.trim() === 'Stop task') as HTMLButtonElement).disabled).toBe(false);
  });

  it('tries a failed row again without asking and shows a toast with See task (TASK-08)', async () => {
    const api = fakeApi();
    vi.mocked(api.list).mockResolvedValueOnce({ items: defaultRows, nextCursor: null }).mockImplementation(() => new Promise(() => undefined));
    const { fixture, toast } = await render(api);
    button(/^Try again: File added /)?.click();
    await flush(fixture);
    expect(api.retry).toHaveBeenCalledWith(FILE_TASK, 3, expect.stringMatching(/^[0-9a-f]{32}$/));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/^Trying again: File added .+\.$/), actionLabel: 'See task' }));
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  it('explains a refused row retry under the row', async () => {
    const api = fakeApi();
    vi.mocked(api.retry).mockResolvedValueOnce({ taskId: FILE_TASK, command: 'retry', state: 'rejected', sourceVersion: 3 });
    const { fixture } = await render(api);
    button(/^Try again: File added /)?.click();
    await flush(fixture);
    expect(text()).toContain("Couldn't try again");
  });

  it('turns stream problems into plain banners (TASK-10)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let onState: ((state: 'connected' | 'disconnected' | 'unauthorized' | 'malformed' | 'gap') => void) | undefined;
      const api = fakeApi();
      vi.mocked(api.subscribe).mockImplementation((_id, _last, _event, state) => { onState = state; return () => undefined; });
      const { fixture } = await render(api, { id: TASK });
      onState?.('connected');
      fixture.detectChanges();
      expect(document.querySelector('aside')?.textContent).toContain('Live');
      onState?.('gap');
      await flush(fixture);
      expect(text()).toContain('Catching up');
      onState?.('disconnected');
      fixture.detectChanges();
      expect(text()).not.toContain('Reconnecting…');
      await vi.advanceTimersByTimeAsync(3100);
      fixture.detectChanges();
      expect(text()).toContain('Reconnecting…');
      await vi.advanceTimersByTimeAsync(12000);
      fixture.detectChanges();
      expect(text()).toContain('Live updates are paused');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TasksPageComponent structure regressions', () => {
  const presentation = readFileSync('libs/aura/activity/tasks/src/lib/tasks-presentation.ts', 'utf8');
  it('keeps the shell as the only main landmark and the page header as the only h1', () => {
    expect(template).not.toMatch(/<main\b/);
    expect(template).not.toMatch(/<h1\b/);
    expect(template).toContain('<aura-page-header');
  });

  it('bounds long titles and lines without clipping the page', () => {
    expect(styles).toContain('text-overflow: ellipsis');
    expect(styles).toContain('-webkit-line-clamp: 2');
    expect(styles).toContain('overflow-wrap: anywhere');
    expect(styles).not.toContain('overflow-x: hidden');
  });

  it('builds source links only through the fail-closed resolver', () => {
    expect(presentation).toContain('resolveTaskSource(task)');
    expect(template).not.toContain("routeKey === 'research_detail'");
  });
});
