import { Component, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { ToolStatusData } from '@aura/aura-api-client';
import { AuraPreferencesService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConversationStore } from '../../conversation-store';
import { conversation, createDetailsStore, run } from './details-test-store';
import { RunDetailsDialogComponent } from './run-details-dialog.component';

beforeAll(() => {
  try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }
});

@Component({
  standalone: true,
  imports: [RunDetailsDialogComponent],
  template: `<aura-run-details-dialog [open]="open()" [runId]="runId()" (closed)="closes = closes + 1; open.set(false)" />`,
})
class HostComponent {
  readonly open = signal(true);
  readonly runId = signal<string | null>(null);
  closes = 0;
}

const tools = (count: number): ReadonlyArray<ToolStatusData> =>
  Array.from({ length: count }, (_, index) => ({ callId: `call-${index}`, toolId: `tool_${index}`, toolVersion: 1, status: 'completed', resultCount: index }));

function setup(store = createDetailsStore()): { fixture: ComponentFixture<HostComponent>; root: HTMLElement; store: ReturnType<typeof createDetailsStore> } {
  TestBed.configureTestingModule({ providers: [{ provide: ConversationStore, useValue: store }] });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, store };
}

const buttons = (root: HTMLElement, label: string): HTMLButtonElement[] =>
  [...root.querySelectorAll('button')].filter((button) => button.textContent?.trim() === label) as HTMLButtonElement[];

describe('RunDetailsDialogComponent', () => {
  afterEach(() => {
    TestBed.inject(AuraPreferencesService).setShowTechnicalDetails(false);
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
  });

  it('shows the empty state when nothing has been recorded', () => {
    const { root } = setup();
    expect(root.textContent).toContain('Details (advanced)');
    expect(root.textContent).toContain('How answers in this chat were made');
    expect(root.textContent).toContain('No answers have been recorded for this chat yet.');
  });

  it('shows a loading skeleton while the chat loads', () => {
    const store = createDetailsStore();
    store.loading.set(true);
    const { root } = setup(store);
    expect(root.querySelector('aura-loading-state')).not.toBeNull();
  });

  it('lists answers newest first with plain status, assistant and model, and no Observatory link', () => {
    const store = createDetailsStore(conversation({
      runs: [run({ id: 'run-old', createdAt: '2026-11-25T10:00:00Z' }), run({ id: 'run-new', createdAt: '2026-11-26T10:00:00Z' })],
    }));
    const { root } = setup(store);
    const cards = [...root.querySelectorAll('[data-run-id]')];
    expect(cards.map((card) => card.getAttribute('data-run-id'))).toEqual(['run-new', 'run-old']);
    expect(cards[0].textContent).toContain('Finished');
    expect(cards[0].textContent).toContain('Home helper (version 3)');
    expect(cards[0].textContent).toContain('Small model');
    expect(root.textContent).not.toMatch(/observatory/i);
  });

  it('collapses long tool lists behind "Show N more tools"', () => {
    const store = createDetailsStore(conversation({ runs: [run({ id: 'run-1' })] }));
    store.toolsSignal.set({ 'run-1': tools(8) });
    const { fixture, root } = setup(store);
    expect(root.querySelectorAll('.tools li').length).toBe(5);
    const more = buttons(root, 'Show 3 more tools')[0];
    expect(more).toBeDefined();
    more.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.tools li').length).toBe(8);
    expect(buttons(root, 'Show 3 more tools').length).toBe(0);
  });

  it('offers Try again on a retryable failure and Stop on the answer being written', () => {
    const active = run({ id: 'run-live', status: 'running', finishedAt: null, createdAt: '2026-11-26T11:00:00Z' });
    const store = createDetailsStore(conversation({
      currentRun: active,
      runs: [active, run({ id: 'run-failed', status: 'failed', error: { code: 'MODEL_TIMEOUT', message: 'x', retryable: true, traceId: 'y' } })],
    }));
    const { root } = setup(store);
    expect(root.textContent).toContain('The model took too long to answer.');
    expect(root.textContent).toContain('Can retry');
    buttons(root, 'Stop this answer')[0].click();
    buttons(root, 'Try again')[0].click();
    expect(store.calls.cancel).toEqual(['run-live']);
    expect(store.calls.retry).toEqual(['run-failed']);
  });

  it('hides Stop and Try again in an archived chat and says why', () => {
    const active = run({ id: 'run-live', status: 'running', finishedAt: null });
    const store = createDetailsStore(conversation({
      archivedAt: '2026-11-26T12:00:00Z', currentRun: active,
      runs: [active, run({ id: 'run-failed', status: 'failed', error: { code: 'MODEL_TIMEOUT', message: 'x', retryable: true, traceId: 'y' } })],
    }));
    const { root } = setup(store);
    expect(root.textContent).toContain("This chat is archived, so answers can't be stopped or retried.");
    expect(buttons(root, 'Stop this answer').length).toBe(0);
    expect(buttons(root, 'Try again').length).toBe(0);
  });

  it('shows run ids and revisions only with technical details turned on', () => {
    const store = createDetailsStore(conversation({ runs: [run({ id: 'run-7f3a', personaRevisionId: 'psr-9' })] }));
    const { fixture, root } = setup(store);
    expect(root.textContent).not.toContain('Technical details');
    expect(root.textContent).not.toContain('run-7f3a');
    TestBed.inject(AuraPreferencesService).setShowTechnicalDetails(true);
    fixture.detectChanges();
    expect(root.textContent).toContain('Technical details');
    expect(root.textContent).toContain('run-7f3a');
    expect(root.textContent).toContain('psr-9');
  });

  it('marks the requested answer and closes from the Close button', () => {
    const store = createDetailsStore(conversation({ runs: [run({ id: 'run-a' }), run({ id: 'run-b', createdAt: '2026-11-26T11:00:00Z' })] }));
    TestBed.configureTestingModule({ providers: [{ provide: ConversationStore, useValue: store }] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.runId.set('run-a');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-run-id="run-a"]')?.getAttribute('aria-current')).toBe('true');
    expect(root.querySelector('[data-run-id="run-b"]')?.getAttribute('aria-current')).toBeNull();
    buttons(root, 'Close')[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
  });
});
