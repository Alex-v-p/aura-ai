import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { EvaluationDeletionAction } from '@aura/observatory-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RetentionRequest, RetentionState } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { EvaluationWorkspaceStore } from '../evaluation/evaluation-workspace.store';
import { ObsStoragePageComponent } from './storage-page.component';

function stores(startResult: RetentionState = { action: null, running: true, error: null }) {
  const retention = signal<RetentionState>({ action: null, running: false, error: null });
  const observatory = {
    snapshot: signal({ overview: { observationCount: 48210 }, state: 'ready' }),
    retention,
    load: vi.fn(async () => undefined),
    createRetention: vi.fn<(request: RetentionRequest) => Promise<void>>(async () => { retention.set(startResult); }),
  };
  const evaluation = {
    busyAction: signal<string | null>(null),
    data: signal<{ deletion: EvaluationDeletionAction | null }>({ deletion: null }),
    delete: vi.fn(async () => undefined),
    clear: vi.fn(),
  };
  return { observatory, evaluation };
}

function render(startResult?: RetentionState) {
  const { observatory, evaluation } = stores(startResult);
  TestBed.configureTestingModule({ providers: [{ provide: ObservatoryStore, useValue: observatory }, { provide: EvaluationWorkspaceStore, useValue: evaluation }] });
  const fixture = TestBed.createComponent(ObsStoragePageComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent?.trim() === text);
  const dialogButton = (text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('dialog[open] button')).find((item) => item.textContent?.trim() === text);
  const type = (selector: string, value: string) => {
    const input = root.querySelector<HTMLInputElement>(selector);
    if (!input) throw new Error(`missing ${selector}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  return { fixture, root, observatory, evaluation, button, dialogButton, type };
}

describe('Storage and cleanup page', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows the stored record count and what is always kept', () => {
    const { root } = render();
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.textContent).toContain('48,210 records stored');
    expect(root.textContent).toContain("What's always kept");
    expect(root.textContent).toContain('Removes all 48,210 stored records.');
  });

  it('deletes everything only after typing DELETE EVERYTHING, with Cancel focused first', async () => {
    const { root, fixture, observatory, button, dialogButton, type } = render();
    button('Delete all records…')?.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Delete all 48,210 records?');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(dialogButton('Cancel'));
    const confirm = dialogButton('Delete everything') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    type('dialog[open] input[type="text"]', 'DELETE');
    expect(confirm.disabled).toBe(true);
    type('dialog[open] input[type="text"]', 'DELETE EVERYTHING');
    expect(confirm.disabled).toBe(false);
    confirm.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(observatory.createRetention).toHaveBeenCalledWith({ action: 'purge_all', confirmation: 'purge-all' });
    expect(root.querySelector('obs-cleanup-confirm-dialog')).toBeNull();
    expect(root.textContent).toContain('Deleting all records…');
    expect(button('Delete all records…')?.disabled).toBe(true);
  });

  it('deletes older records with DELETE and sends the UTC cutoff of your local date', async () => {
    const { fixture, observatory, button, dialogButton, type, root } = render();
    expect(button('Delete older records…')?.disabled).toBe(true);
    type('#storage-cutoff', '2026-10-01T00:00');
    expect(root.textContent).toContain('UTC');
    button('Delete older records…')?.click();
    fixture.detectChanges();
    type('dialog[open] input[type="text"]', 'DELETE');
    dialogButton('Delete records')?.click();
    await fixture.whenStable();
    expect(observatory.createRetention).toHaveBeenCalledWith({ action: 'delete_before', cutoff: new Date('2026-10-01T00:00').toISOString(), confirmation: 'delete-before' });
  });

  it('blocks a cutoff in the future, which would delete everything behind a weaker confirm', () => {
    const { root, button, type } = render();
    type('#storage-cutoff', '2999-01-01T00:00');
    expect(root.textContent).toContain('Pick a date and time in the past.');
    expect(button('Delete older records…')?.disabled).toBe(true);
    type('#quality-cutoff', '2999-01-01T00:00');
    expect(button('Delete older check data')?.disabled).toBe(true);
  });

  it('keeps the dialog open with the reason when the cleanup cannot start', async () => {
    const { fixture, root, button, dialogButton, type } = render({ action: null, running: false, error: 'conflict' });
    button('Delete all records…')?.click();
    fixture.detectChanges();
    type('dialog[open] input[type="text"]', 'DELETE EVERYTHING');
    dialogButton('Delete everything')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('obs-cleanup-confirm-dialog')).not.toBeNull();
    expect(root.textContent).toContain('Another cleanup is already running. Nothing was deleted.');
    dialogButton('Close')?.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Another cleanup is already running');
    expect(root.textContent).toContain('Reference code: conflict');
  });

  it('cleans up quality check data separately, with a typed confirm for everything', async () => {
    const { fixture, root, evaluation, button, dialogButton, type } = render();
    button('Delete all check data')?.click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Delete all check data?');
    expect(dialogButton('Keep it')).toBeTruthy();
    const confirm = dialogButton('Delete all') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    type('dialog[open] input[type="text"]', 'delete all check data');
    confirm.click();
    await fixture.whenStable();
    expect(evaluation.delete).toHaveBeenCalledWith('purge_all');
    evaluation.data.set({ deletion: { actionId: 'd-1', scope: 'purge_all', resourceId: null, resourceVersion: null, cutoff: null, status: 'succeeded', deletedArtifactCount: 2, deletedMetadataCount: 5, failureCode: null, createdAt: '2026-11-26T10:00:00Z', startedAt: null, finishedAt: null } });
    fixture.detectChanges();
    expect(root.textContent).toContain('Deleted all check data: 5 records and 2 files.');
  });

  it('deletes check data before a date after a plain confirm', async () => {
    const { fixture, evaluation, button, dialogButton, type } = render();
    type('#quality-cutoff', '2026-10-01T00:00');
    button('Delete older check data')?.click();
    fixture.detectChanges();
    dialogButton('Delete')?.click();
    await fixture.whenStable();
    expect(evaluation.delete).toHaveBeenCalledWith('cutoff', undefined, new Date('2026-10-01T00:00').toISOString());
  });
});
