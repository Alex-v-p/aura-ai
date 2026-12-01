import { Component, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { MemoryActivity, MemoryDetail } from '@aura/aura-api-client';
import { AuraPreferencesService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AttachmentSummary } from '../../conversation-attachments';
import { ConversationStore, type ConversationTurn } from '../../conversation-store';
import { ChatDetailsDrawerComponent } from './chat-details-drawer.component';
import { conversation, createDetailsStore, run } from './details-test-store';

beforeAll(() => {
  try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }
});

@Component({
  standalone: true,
  imports: [ChatDetailsDrawerComponent],
  template: `<button type="button" id="opener">Chat menu</button><aura-chat-details-drawer [open]="open()" (closed)="closes = closes + 1; open.set(false)" />`,
})
class HostComponent {
  readonly open = signal(true);
  closes = 0;
}

const file = (index: number, kind: 'document' | 'image' = 'document'): AttachmentSummary => ({
  kind, sourceId: `doc-${index}`, displayFilename: `Notes ${index}.pdf`, mediaType: 'application/pdf', byteCount: 100, availability: 'available',
});
const recalled = (id: string, memoryId: string): MemoryActivity => ({
  id, action: 'recalled', status: 'completed', scope: null, candidateId: null, memoryId, memoryRevisionId: null, policyRevisionId: null,
  embeddingGenerationId: null, reconciliationStatus: 'settled', occurredAt: '2026-11-26T10:12:00Z',
} as unknown as MemoryActivity);
const turn = (id: string, extra: Partial<ConversationTurn> = {}): ConversationTurn => ({ id, role: 'assistant', text: 'Answer', ...extra });

function setup(store = createDetailsStore()): { fixture: ComponentFixture<HostComponent>; root: HTMLElement; store: ReturnType<typeof createDetailsStore> } {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ConversationStore, useValue: store }] });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, store };
}

const button = (root: HTMLElement, label: string): HTMLButtonElement | undefined =>
  [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe('ChatDetailsDrawerComponent', () => {
  afterEach(() => {
    TestBed.inject(AuraPreferencesService).setShowTechnicalDetails(false);
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
  });

  it('shows the assistant as a link, the personality default and the empty files and memory states', () => {
    const { root } = setup();
    expect(root.querySelector('aside[role="dialog"] h2')?.textContent).toBe('Chat details');
    const assistant = [...root.querySelectorAll('a')].find((link) => link.textContent?.trim() === 'Home helper');
    expect(assistant?.getAttribute('href')).toBe('/agents/agent-home');
    expect(root.textContent).toContain("The assistant's default");
    expect(root.textContent).toContain('None yet. Use Add files under the message box.');
    expect(root.textContent).toContain('Nothing from memory was used in this chat.');
    expect([...root.querySelectorAll('a')].find((link) => link.textContent?.trim() === 'Manage memory')?.getAttribute('href')).toBe('/memory');
    expect(root.textContent).not.toMatch(/observatory/i);
  });

  it('shows the first 5 files as links, then "Show all N files"', () => {
    const files = Array.from({ length: 7 }, (_, index) => file(index));
    const store = createDetailsStore(conversation({ turns: [turn('t1', { attachments: files.slice(0, 4) }), turn('t2', { attachments: [files[0], ...files.slice(4)] })] }));
    const { fixture, root } = setup(store);
    expect(root.textContent).toContain('Files in this chat · 7');
    expect(root.querySelectorAll('.rows a.row-link').length).toBe(5);
    expect(root.querySelector('.rows a.row-link')?.getAttribute('href')).toBe('/documents/doc-0');
    button(root, 'Show all 7 files')?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.rows a.row-link').length).toBe(7);
  });

  it('lists the memories used and asks the store for their text once', () => {
    const store = createDetailsStore(conversation({ turns: [turn('t1', { memoryActivities: [recalled('act-1', 'mem-1')] }), turn('t2', { memoryActivities: [recalled('act-2', 'mem-1')] })] }));
    store.recordsSignal.set({ 'act-1': { kind: 'memory', detail: { id: 'mem-1', currentRevision: { content: 'Household of 4 people' } } as unknown as MemoryDetail } });
    const { root } = setup(store);
    expect(root.textContent).toContain('Household of 4 people');
    expect(root.querySelectorAll('#chat-details-memory ~ .rows li').length).toBe(1);
    expect(store.calls.loadMemory).toEqual([]);
  });

  it('keeps ids under Advanced and only with technical details on', () => {
    const store = createDetailsStore(conversation({ runs: [run({ id: 'run-7f3a' })] }));
    store.branchCount.set(2);
    const { fixture, root } = setup(store);
    const advanced = root.querySelector('details.advanced') as HTMLDetailsElement;
    expect(advanced.querySelector('summary')?.textContent).toBe('Advanced');
    expect(advanced.textContent).toContain('Small model (from the assistant)');
    expect(advanced.textContent).toContain('Finished in 14 s');
    expect(advanced.textContent).toContain('Answer versions');
    expect(advanced.textContent).not.toContain('run-7f3a');
    TestBed.inject(AuraPreferencesService).setShowTechnicalDetails(true);
    fixture.detectChanges();
    expect(advanced.textContent).toContain('run-7f3a');
    expect(advanced.textContent).toContain('chat-1');
  });

  it('closes itself and opens "Details (advanced)" from "See how this answer was made"', () => {
    const store = createDetailsStore(conversation({ runs: [run({ id: 'run-1' })] }));
    const { fixture, root } = setup(store);
    button(root, 'See how this answer was made')?.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
    expect(root.querySelector('aside[role="dialog"]')).toBeNull();
    expect(root.querySelector('dialog[open]')?.textContent).toContain('Details (advanced)');
    expect(root.querySelector('[data-run-id="run-1"]')?.getAttribute('aria-current')).toBe('true');
  });

  it('shows loading, error and no-access states', () => {
    const store = createDetailsStore();
    store.loading.set(true);
    const { fixture, root } = setup(store);
    expect(root.querySelector('aura-loading-state')).not.toBeNull();
    store.authState.set('error');
    fixture.detectChanges();
    expect(root.textContent).toContain("Couldn't load the chat details.");
    expect(root.textContent).toContain('The chat itself still works.');
    button(root, 'Try again')?.click();
    expect(store.calls.load).toBe(1);
    store.authState.set('forbidden');
    fixture.detectChanges();
    expect(root.textContent).toContain("You can't see this chat's details");
  });
});
