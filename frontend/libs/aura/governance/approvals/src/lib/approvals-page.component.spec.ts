import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalApiError, type ApprovalDetail, type ApprovalPage, type ApprovalStatus, type ApprovalSummary, type ApprovalsApi } from './approval-models';
import { ApprovalStore } from './approval-store';
import { AuraApprovalsApi } from './approvals-api';
import { ApprovalsPageComponent } from './approvals-page.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised by another spec in this run */ }

const at = (hoursFromNow: number): string => new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();
const summary = (id: string, overrides: Partial<ApprovalSummary> = {}): ApprovalSummary => ({ id, proposalId: `${id}-proposal`, runId: `${id}-run`, conversationId: `${id}-chat`, toolCallId: `${id}-call`, toolId: 'reminder.create', toolVersion: 1, status: 'pending', executionStatus: 'not_started', version: 1, createdAt: at(-1), updatedAt: at(-1), expiresAt: at(23), decidedAt: null, ...overrides } as ApprovalSummary);
const reminder = (item: ApprovalSummary, content: string): ApprovalDetail => ({ ...item, proposal: { id: item.proposalId, content, dueAt: at(40) } } as ApprovalDetail);
const workflowSummary = (id: string): ApprovalSummary => ({ id, proposalId: `${id}-proposal`, origin: 'manual_workflow_instance', runId: null, conversationId: null, toolCallId: null, toolId: 'workflow.owner_approval', toolVersion: 1, workflowId: 'wf-1', workflowRevisionId: 'rev-1', workflowInstanceId: 'inst-1', workflowStepOrdinal: 2, workflowStepExecutionId: 'exec-1', status: 'pending', executionStatus: 'not_started', version: 1, createdAt: at(-1), updatedAt: at(-1), expiresAt: at(2), decidedAt: null });

class FakeApprovalsApi implements ApprovalsApi {
  pending: ApprovalSummary[] = [];
  history: ApprovalSummary[] = [];
  details: Record<string, ApprovalDetail> = {};
  listError: number | null = null;
  decisionError: number | null = null;
  readonly list = vi.fn(async (_cursor?: string, status?: ApprovalStatus): Promise<ApprovalPage> => {
    if (this.listError) throw new ApprovalApiError(this.listError, 'list failed');
    return { items: status === 'pending' ? [...this.pending] : [...this.history], nextCursor: null };
  });
  readonly get = vi.fn(async (id: string): Promise<ApprovalDetail> => {
    const detail = this.details[id];
    if (!detail) throw new ApprovalApiError(404, 'missing');
    return detail;
  });
  readonly approve = vi.fn(async (id: string) => this.decide(id, 'approved'));
  readonly reject = vi.fn(async (id: string) => this.decide(id, 'rejected'));
  stream(): { close(): void } { return { close: () => undefined }; }
  private decide(id: string, status: 'approved' | 'rejected'): ApprovalSummary {
    if (this.decisionError) throw new ApprovalApiError(this.decisionError, 'decision failed');
    const { proposal: _proposal, ...current } = this.details[id];
    void _proposal;
    const decided = { ...current, status, executionStatus: status === 'approved' ? 'queued' : 'denied', version: current.version + 1, decidedAt: new Date().toISOString() } as ApprovalSummary;
    this.details[id] = { ...this.details[id], ...decided } as ApprovalDetail;
    this.pending = this.pending.filter((item) => item.id !== id);
    this.history = [decided, ...this.history];
    return decided;
  }
}

const settle = async (harness: RouterTestingHarness): Promise<void> => {
  for (let index = 0; index < 6; index += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); harness.detectChanges(); }
};
const text = (root: ParentNode): string => (root.textContent ?? '').replace(/\s+/g, ' ');
const drawer = (): HTMLElement | null => document.querySelector('aside[role="dialog"]');
const buttonNamed = (root: ParentNode, name: string): HTMLButtonElement | undefined => Array.from(root.querySelectorAll('button')).find((button) => text(button).trim() === name) as HTMLButtonElement | undefined;

describe('ApprovalsPageComponent (Inbox › Needs you)', () => {
  let api: FakeApprovalsApi;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    api = new FakeApprovalsApi();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'approvals', component: ApprovalsPageComponent }, { path: 'approvals/:id', component: ApprovalsPageComponent }, { path: 'conversation/:id', children: [] }, { path: 'workflows/:id/instances/:iid', children: [] }]),
        { provide: AuraApprovalsApi, useValue: api },
      ],
    });
    harness = await RouterTestingHarness.create();
    document.body.appendChild(harness.fixture.nativeElement);
  });
  afterEach(() => { TestBed.inject(AuraToastService).clear(); harness.fixture.nativeElement.remove(); TestBed.resetTestingModule(); });

  async function open(url: string): Promise<HTMLElement> {
    await TestBed.inject(ApprovalStore).refresh();
    await harness.navigateByUrl(url);
    await settle(harness);
    return harness.fixture.nativeElement as HTMLElement;
  }

  it('shows the Inbox header, the Waiting list sorted by expiry and no decision buttons on rows', async () => {
    const later = summary('later', { expiresAt: at(23) });
    const soon = summary('soon', { toolId: 'reminder.series.pause', expiresAt: at(0.5) });
    api.pending = [later, soon];
    const root = await open('/approvals');
    expect(root.querySelector('h1')?.textContent).toBe('Inbox');
    expect(text(root.querySelector('nav[aria-label="Inbox sections"]') as HTMLElement)).toContain('Needs you');
    const rows = Array.from(root.querySelectorAll('ul[aria-label="Waiting requests"] > li'));
    expect(rows.map((row) => row.querySelector('.row-title')?.textContent)).toEqual(['Pause a repeating reminder', 'Add a reminder']);
    expect(text(rows[0])).toContain('From a chat · expires in 30 min');
    expect(text(rows[0])).toContain('Needs you');
    expect(rows[0].querySelector('a#approval-soon')?.getAttribute('href')).toBe('/approvals/soon');
    expect(rows[0].querySelector('button[aria-label="More actions for Pause a repeating reminder"]')).not.toBeNull();
    expect(buttonNamed(root, 'Approve')).toBeUndefined();
    expect(text(root)).toContain('Expiring soonest first');
    expect(buttonNamed(root, 'Waiting 2')).toBeDefined();
  });

  it('shows the empty Waiting state and switches to Decided, grouped by day', async () => {
    api.history = [summary('done', { status: 'approved', executionStatus: 'completed', decidedAt: at(-0.002), updatedAt: at(-0.002) }), summary('no', { status: 'rejected', executionStatus: 'denied', decidedAt: at(-0.001), updatedAt: at(-0.001) })];
    const root = await open('/approvals');
    expect(text(root)).toContain('Nothing needs you');
    expect(text(root)).toContain('When an assistant wants to do something that needs your OK, it waits here.');
    buttonNamed(root, 'See past decisions')?.click();
    await settle(harness);
    expect(root.querySelector('h2.day-heading')?.textContent).toBe('Today');
    const decided = text(root.querySelector('ul[aria-label="Decided today"]') as HTMLElement);
    expect(decided).toContain('Approved');
    expect(decided).toContain('Result: Done');
    expect(decided).toContain('Declined');
    expect(text(root)).toContain('Newest first');
  });

  it('shows the list error with Try again, and the permission state without a retry', async () => {
    api.listError = 503;
    let root = await open('/approvals');
    expect(text(root)).toContain('Waiting requests are unavailable');
    expect(buttonNamed(root, 'Try again')).toBeDefined();
    api.listError = 403;
    await TestBed.inject(ApprovalStore).refresh();
    await settle(harness);
    root = harness.fixture.nativeElement;
    expect(text(root)).toContain("You can't see this inbox");
    expect(buttonNamed(root, 'Try again')).toBeUndefined();
  });

  it('opens a reminder request in the panel with what will happen, one primary Approve and a collapsed Advanced', async () => {
    const item = summary('timber');
    api.pending = [item];
    api.details = { timber: reminder(item, 'Order timber for the shed') };
    await open('/approvals/timber');
    const panel = drawer() as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.querySelector('#approval-detail-heading')?.textContent).toBe('Add a reminder: “Order timber for the shed”');
    expect(text(panel)).toContain('Aura is waiting for your OK before it does this.');
    expect(text(panel)).toContain('What will happen');
    expect(text(panel)).toContain('Aura will add this reminder:');
    expect(text(panel)).toContain('Aura, in a chat');
    expect(text(panel)).toContain('Your decision is final. If you decline, nothing is added.');
    expect(panel.querySelectorAll('button.variant-primary').length).toBe(1);
    expect(buttonNamed(panel, 'Approve')).toBeDefined();
    expect(buttonNamed(panel, 'Decline')).toBeDefined();
    expect(panel.querySelector('a[href="/conversation/timber-chat"]')?.textContent).toContain('Open the chat it came from');
    const advanced = panel.querySelector('details.advanced') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(text(advanced)).toContain('reminder.create · version 1');
    expect(advanced.querySelector('button[aria-label="Copy approval ID"]')).not.toBeNull();
    expect(text(advanced)).toContain("Operation, target type and target ID don't apply to a new reminder");
  });

  it('approves, shows the success toast with See decided and opens the next waiting request', async () => {
    const first = summary('first', { expiresAt: at(1) });
    const second = summary('second', { expiresAt: at(5) });
    api.pending = [first, second];
    api.details = { first: reminder(first, 'Call the plumber'), second: reminder(second, 'Water the plants') };
    await open('/approvals/first');
    buttonNamed(drawer() as HTMLElement, 'Approve')?.click();
    await settle(harness);
    expect(api.approve).toHaveBeenCalledWith('first', 1);
    const toasts = TestBed.inject(AuraToastService).toasts();
    expect(toasts.map((toast) => [toast.message, toast.actionLabel])).toEqual([['Approved. Aura is adding the reminder.', 'See decided']]);
    expect(TestBed.inject(Router).url).toBe('/approvals/second');
    await settle(harness);
    expect(drawer()?.querySelector('#approval-detail-heading')?.textContent).toBe('Add a reminder: “Water the plants”');
  });

  it('closes the panel after declining the last waiting request', async () => {
    const only = summary('only');
    api.pending = [only];
    api.details = { only: reminder(only, 'Renew the passport') };
    await open('/approvals/only');
    buttonNamed(drawer() as HTMLElement, 'Decline')?.click();
    await settle(harness);
    expect(api.reject).toHaveBeenCalledWith('only', 1);
    expect(TestBed.inject(AuraToastService).toasts()[0]?.message).toBe('Declined. Nothing was added.');
    expect(TestBed.inject(Router).url).toBe('/approvals');
    expect(drawer()).toBeNull();
  });

  it('never shows an unconfirmed decision as success and hides the buttons until refreshed', async () => {
    const item = summary('unsure');
    api.pending = [item];
    api.details = { unsure: reminder(item, 'Book the car service') };
    api.decisionError = 503;
    await open('/approvals/unsure');
    buttonNamed(drawer() as HTMLElement, 'Approve')?.click();
    await settle(harness);
    const panel = drawer() as HTMLElement;
    expect(text(panel)).toContain("We're not sure your decision went through");
    expect(buttonNamed(panel, 'Approve')).toBeUndefined();
    expect(buttonNamed(panel, 'Decline')).toBeUndefined();
    expect(buttonNamed(panel, 'Refresh')).toBeDefined();
    expect(TestBed.inject(AuraToastService).toasts()).toEqual([]);
    expect(TestBed.inject(Router).url).toBe('/approvals/unsure');
  });

  it('shows the not-found state for a bad or removed id', async () => {
    const root = await open('/approvals/gone');
    const panel = drawer() as HTMLElement;
    expect(text(panel)).toContain("We can't find this request");
    expect(text(panel)).toContain('It may have been deleted, or the link is wrong.');
    buttonNamed(panel, 'Back to Needs you')?.click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/approvals');
    expect(root).toBeTruthy();
  });

  it('renders a workflow step with the step list, workflow run link and no chat link', async () => {
    const item = workflowSummary('step');
    api.pending = [item];
    api.details = { step: { ...item, proposal: { workflowId: 'wf-1', workflowRevisionId: 'rev-1', workflowInstanceId: 'inst-1', workflowDisplayName: 'Friday wrap-up', stepOrdinal: 2, stepExecutionId: 'exec-1', nextStepKind: 'agent_run', consequence: 'continue_to_agent_run', consequenceCopy: 'Approve this step to continue to the agent run.', ownerScopeId: 'o', workspaceScopeId: 'w', origin: 'manual_workflow_instance', expiresAt: item.expiresAt } } as ApprovalDetail };
    await open('/approvals/step');
    const panel = drawer() as HTMLElement;
    expect(panel.querySelector('#approval-detail-heading')?.textContent).toBe('Continue “Friday wrap-up”?');
    expect(text(panel)).toContain('The workflow paused at step 2 and is waiting for your OK.');
    expect(text(panel)).toContain('Step 2 · Your OK (now)');
    expect(text(panel)).toContain('If you approve, an assistant runs the next step right away.');
    expect(panel.querySelector('a[href="/workflows/wf-1/instances/inst-1"]')?.textContent).toContain('Open workflow run');
    expect(text(panel)).not.toContain('Open the chat it came from');
    buttonNamed(panel, 'Approve')?.click();
    await settle(harness);
    expect(TestBed.inject(AuraToastService).toasts()[0]?.message).toBe('Approved. “Friday wrap-up” will continue.');
  });

  it('shows a decided request read-only with the final note', async () => {
    const item = summary('final', { status: 'approved', executionStatus: 'completed', version: 2, decidedAt: at(-1) });
    api.history = [item];
    api.details = { final: reminder(item, 'Call the plumber about the boiler') };
    await open('/approvals/final');
    const panel = drawer() as HTMLElement;
    expect(text(panel)).toContain('Approved');
    expect(text(panel)).toContain('Result: Done');
    expect(text(panel)).toContain("This decision is final and can't be changed.");
    expect(text(panel)).toContain('What happened');
    expect(buttonNamed(panel, 'Approve')).toBeUndefined();
    expect(text(panel.querySelector('details.advanced') as HTMLElement)).toContain('approved · run completed');
  });

  it('row menu: Approve… opens the panel first with Approve focused, never deciding from the list', async () => {
    const item = summary('menu');
    api.pending = [item];
    api.details = { menu: reminder(item, 'Take the bins out') };
    const root = await open('/approvals');
    (root.querySelector('button[aria-label="More actions for Add a reminder"]') as HTMLButtonElement).click();
    await settle(harness);
    const items = Array.from(document.querySelectorAll('[role="menuitem"]')).map((element) => text(element).trim());
    expect(items).toEqual(['See details', 'Approve…', 'Decline…']);
    (Array.from(document.querySelectorAll('[role="menuitem"]')).find((element) => text(element).trim() === 'Approve…') as HTMLElement).click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/approvals/menu');
    expect(api.approve).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe('approval-approve-button');
  });

  it('shows the signed-out state with Sign in again after a 401', async () => {
    api.listError = 401;
    const root = await open('/approvals');
    expect(text(root)).toContain('Your session ended');
    expect(text(root)).toContain('Sign in again to see your requests. Nothing was changed.');
    expect(buttonNamed(root, 'Sign in again')?.classList.contains('variant-primary')).toBe(true);
  });

  it('closes the panel with Escape and returns to the list', async () => {
    const item = summary('esc');
    api.pending = [item];
    api.details = { esc: reminder(item, 'Pay rent') };
    const root = await open('/approvals');
    (root.querySelector('a#approval-esc') as HTMLAnchorElement).click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/approvals/esc');
    (drawer() as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/approvals');
    expect(drawer()).toBeNull();
    expect(document.activeElement?.id).toBe('approval-esc');
  });
});
