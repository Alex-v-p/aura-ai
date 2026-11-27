import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActiveGeneratedArtifactDetail, GeneratedArtifactRevision } from './artifacts-models';
import { ArtifactsStore, type ArtifactDeleteOutcome } from './artifacts-store';
import { MadeDeleteDialogComponent, deleteDialogBody } from './made-delete-dialog.component';

const revision: GeneratedArtifactRevision = { revision: 2, mediaType: 'text/markdown; charset=utf-8', sha256: 'a'.repeat(64), byteCount: 10, creatorComponent: 'research', previousRevision: 1, createdAt: '2026-11-26T10:00:00Z' };

function detail(overrides: Partial<ActiveGeneratedArtifactDetail> = {}): ActiveGeneratedArtifactDetail {
  return {
    id: 'art-1', kind: 'research_report', title: 'Heat pumps vs gas boilers for a 1970s house', mediaType: 'text/markdown; charset=utf-8',
    contentState: 'active', currentRevision: 2, version: 3,
    capabilities: { canPreview: true, canDownload: true, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T11:20:00Z',
    lineage: { taskId: 'task-1', runId: null, conversationId: null, workspaceId: null }, revision, ...overrides,
  };
}

function fakeStore(outcome: ArtifactDeleteOutcome = 'pending') {
  const saving = signal(false);
  return {
    saving,
    signedOut: signal(false),
    noAccess: signal(false),
    revisions: signal<ReadonlyArray<GeneratedArtifactRevision>>([]),
    delete: vi.fn(async (): Promise<ArtifactDeleteOutcome> => outcome),
  };
}

function setup(store = fakeStore(), item = detail()) {
  TestBed.configureTestingModule({ providers: [{ provide: ArtifactsStore, useValue: store }] });
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const fixture = TestBed.createComponent(MadeDeleteDialogComponent);
  fixture.componentRef.setInput('detail', item);
  fixture.componentRef.setInput('open', true);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  let closes = 0;
  fixture.componentInstance.closed.subscribe(() => { closes += 1; });
  const button = (id: string) => root.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement;
  return { fixture, root, store, show, button, closes: () => closes };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('MadeDeleteDialogComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { document.body.innerHTML = ''; TestBed.resetTestingModule(); });

  it('says how many versions go and what stays', () => {
    const research = detail();
    expect(deleteDialogBody(research, 1)).toBe("Aura removes this report. The research it came from stays. You can't undo this.");
    expect(deleteDialogBody(research, 2)).toBe("Aura removes this report and both of its versions. The research it came from stays. You can't undo this.");
    expect(deleteDialogBody(research, 5)).toBe("Aura removes this report and all 5 of its versions. The research it came from stays. You can't undo this.");
    const chat = detail({ kind: 'generated_text', lineage: { taskId: null, runId: null, conversationId: 'conv-1', workspaceId: null } });
    expect(deleteDialogBody(chat, 1)).toBe("Aura removes this item. The chat it came from stays. You can't undo this.");
    const none = detail({ kind: 'generated_data', lineage: { taskId: null, runId: null, conversationId: null, workspaceId: null } });
    expect(deleteDialogBody(none, 1)).toBe("Aura removes this item. You can't undo this.");
  });

  it('renders the alert dialog with the title, body and Keep it focused first', async () => {
    const { root, button } = setup();
    await flush();
    const dialog = root.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(root.querySelector('h2')?.textContent).toBe('Delete "Heat pumps vs gas boilers for a 1970s house"?');
    expect(root.querySelector('.body')?.textContent).toBe("Aura removes this report and both of its versions. The research it came from stays. You can't undo this.");
    expect(document.activeElement).toBe(button('keep'));
    expect(button('delete').textContent?.trim()).toBe('Delete');
  });

  it('counts loaded versions when the store has them', () => {
    const store = fakeStore();
    store.revisions.set([revision, { ...revision, revision: 1 }, { ...revision, revision: 3 }]);
    const { root } = setup(store);
    expect(root.querySelector('.body')?.textContent).toContain('all 3 of its versions');
  });

  it('closes on Keep it and Escape', () => {
    const { root, button, closes } = setup();
    button('keep').click();
    expect(closes()).toBe(1);
    root.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(closes()).toBe(2);
  });

  it('disables both buttons and reads Deleting… while saving', () => {
    const { fixture, store, button, closes } = setup();
    store.saving.set(true);
    fixture.detectChanges();
    expect(button('keep').disabled).toBe(true);
    expect(button('delete').disabled).toBe(true);
    expect(button('delete').textContent?.trim()).toBe('Deleting…');
    fixture.componentInstance.dismiss();
    expect(closes()).toBe(0);
  });

  it.each([
    ['failed', 'Deleting failed. Nothing changed.'],
    ['unknown', "Aura couldn't confirm the delete. Try again; it won't delete twice."],
  ] as const)('stays open with Try again when the delete is %s', async (outcome, copy) => {
    const { fixture, root, button, show, closes } = setup(fakeStore(outcome));
    button('delete').click();
    await flush();
    fixture.detectChanges();
    expect(closes()).toBe(0);
    expect(show).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent?.trim()).toBe(copy);
    expect(button('delete').textContent?.trim()).toBe('Try again');
  });

  it('closes without an error when the item answers 403 (the drawer shows no access)', async () => {
    const store = fakeStore('failed');
    store.delete.mockImplementation(async () => { store.noAccess.set(true); return 'failed'; });
    const { fixture, root, button, show, closes } = setup(store);
    button('delete').click();
    await flush();
    fixture.detectChanges();
    expect(closes()).toBe(1);
    expect(show).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('closes with "Deleting the report…" when the delete is pending', async () => {
    const { store, button, show, closes } = setup(fakeStore('pending'));
    button('delete').click();
    await flush();
    expect(store.delete).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledWith({ message: 'Deleting the report…' });
    expect(closes()).toBe(1);
  });

  it('closes with "Deleted." when the delete finished', async () => {
    const { button, show, closes } = setup(fakeStore('deleted'));
    button('delete').click();
    await flush();
    expect(show).toHaveBeenCalledWith({ message: 'Deleted.' });
    expect(closes()).toBe(1);
  });
});
