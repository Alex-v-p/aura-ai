import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResearchDeleteDialogComponent, ResearchStopDialogComponent, stopDialogMessage } from './research-dialogs.component';
import { RESEARCH_API, type ResearchApi } from './research-models';
import { RESEARCH_NO_ACCESS_MESSAGE, ResearchStore, type ResearchCancelTarget } from './research-store';

const budget: ResearchBudget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 0, modelCalls: 4 };
function active(overrides: Partial<ActiveResearchDetail> = {}): ActiveResearchDetail {
  return {
    id: 'research-1', taskRef: { taskId: 'task-1' }, mode: 'deep', stage: 'terminal', outcome: 'completed', contentState: 'active', version: 3,
    capabilities: { canCancel: false, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T11:20:00Z', finishedAt: '2026-11-26T11:20:00Z', question: 'Heat pumps vs gas boilers for a 1970s house',
    admittedBudget: budget, consumedBudget: budget, extensionAccepted: false, sourceCount: 9, failureClass: null, artifactRefs: [], citations: [],
    ...overrides,
  } as ActiveResearchDetail;
}
const target: ResearchCancelTarget = { id: 'research-2', version: 1, capabilities: { canCancel: true } };

@Component({
  standalone: true,
  imports: [ResearchStopDialogComponent, ResearchDeleteDialogComponent],
  template: `
    <aura-research-stop-dialog [target]="stopTarget()" [sourceCount]="sources()" (closed)="stopClosed.push($event); stopTarget.set(null)" />
    <aura-research-delete-dialog [open]="deleteOpen()" (closed)="deleteClosed.push($event); deleteOpen.set(false)" />
  `,
})
class HostComponent {
  readonly stopTarget = signal<ResearchCancelTarget | null>(null);
  readonly sources = signal<number | null>(6);
  readonly deleteOpen = signal(false);
  readonly stopClosed: boolean[] = [];
  readonly deleteClosed: boolean[] = [];
}

function setup() {
  const api = { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), subscribe: vi.fn(() => () => undefined) } as unknown as ResearchApi;
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: RESEARCH_API, useValue: api }] });
  const store = TestBed.inject(ResearchStore);
  const toast = TestBed.inject(AuraToastService);
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const dialogs = () => Array.from(root.querySelectorAll('dialog'));
  const button = (dialog: Element, text: string) => Array.from(dialog.querySelectorAll('button')).find(b => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
  const settle = async () => { await fixture.whenStable(); fixture.detectChanges(); };
  return { fixture, root, store, toast, host: fixture.componentInstance, dialogs, button, settle };
}

describe('Research dialogs', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('words the stop message with and without a known source count', () => {
    expect(stopDialogMessage(6)).toBe("Aura stops searching now. The 6 sources it already read are kept, but you won't get a full report.");
    expect(stopDialogMessage(1)).toBe("Aura stops searching now. The 1 source it already read is kept, but you won't get a full report.");
    expect(stopDialogMessage(null)).toBe("Aura stops searching now. The sources it already read are kept, but you won't get a full report.");
  });

  it('opens the stop dialog while a target is set and stops through the store', async () => {
    const { fixture, store, host, dialogs, button, settle } = setup();
    const cancel = vi.spyOn(store, 'cancelResearch').mockResolvedValue(true);
    expect(dialogs()[0].hasAttribute('open')).toBe(false);
    host.stopTarget.set(target);
    fixture.detectChanges();
    const dialog = dialogs()[0];
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('Stop this research?');
    expect(dialog.textContent).toContain('The 6 sources it already read are kept');
    expect(button(dialog, 'Keep running')).toBeTruthy();
    button(dialog, 'Stop research')!.click();
    await settle();
    expect(cancel).toHaveBeenCalledWith(target);
    expect(host.stopClosed).toEqual([true]);
  });

  it('keeps the stop dialog open with an error and Try again when the stop fails', async () => {
    const { fixture, store, host, dialogs, button, settle } = setup();
    const cancel = vi.spyOn(store, 'cancelResearch').mockResolvedValue(false);
    host.stopTarget.set(target);
    fixture.detectChanges();
    button(dialogs()[0], 'Stop research')!.click();
    await settle();
    const dialog = dialogs()[0];
    expect(host.stopClosed).toEqual([]);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Aura couldn't stop it. It's still running.");
    expect(button(dialog, 'Stop research')).toBeUndefined();
    cancel.mockResolvedValue(true);
    button(dialog, 'Try again')!.click();
    await settle();
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(host.stopClosed).toEqual([true]);
  });

  it('closes the stop dialog with false on Keep running without stopping', () => {
    const { fixture, store, host, dialogs, button } = setup();
    const cancel = vi.spyOn(store, 'cancelResearch');
    host.stopTarget.set(target);
    fixture.detectChanges();
    button(dialogs()[0], 'Keep running')!.click();
    expect(cancel).not.toHaveBeenCalled();
    expect(host.stopClosed).toEqual([false]);
  });

  it('deletes without the linked report by default and shows the toast', async () => {
    const { fixture, store, toast, host, dialogs, button, settle } = setup();
    store.selected.set(active());
    const remove = vi.spyOn(store, 'delete').mockResolvedValue(true);
    const show = vi.spyOn(toast, 'show');
    host.deleteOpen.set(true);
    fixture.detectChanges();
    const dialog = dialogs()[1];
    expect(dialog.textContent).toContain('Delete this research?');
    expect(dialog.textContent).toContain("The question, sources and excerpts are removed from Aura. You can't undo this.");
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
    expect(button(dialog, 'Keep research')).toBeTruthy();
    button(dialog, 'Delete research')!.click();
    await settle();
    expect(remove).toHaveBeenCalledWith(false);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Research deleted.' }));
    expect(host.deleteClosed).toEqual([true]);
  });

  it('offers the linked report checkbox and passes deleteLinkedArtifacts when checked', async () => {
    const { fixture, store, host, dialogs, button, settle } = setup();
    store.selected.set(active({ artifactRefs: [{ artifactId: 'artifact-1' }] }));
    store.report.set({ artifactId: 'artifact-1', available: true, title: 'Heat pumps vs gas boilers · Report', parsed: null });
    const remove = vi.spyOn(store, 'delete').mockResolvedValue(true);
    host.deleteOpen.set(true);
    fixture.detectChanges();
    const dialog = dialogs()[1];
    const checkbox = dialog.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(dialog.querySelector('label[for="research-delete-report"]')?.textContent).toContain('Also delete the report saved in Made by Aura');
    expect(dialog.querySelector('aura-badge')?.textContent).toContain('NEW');
    expect(dialog.querySelector('#research-delete-report-help')?.textContent).toBe('"Heat pumps vs gas boilers · Report". If you leave this off, the report stays.');
    checkbox.click();
    fixture.detectChanges();
    button(dialog, 'Delete research')!.click();
    await settle();
    expect(remove).toHaveBeenCalledWith(true);
  });

  it('omits the quoted title when the report title is unknown', () => {
    const { fixture, store, host, dialogs } = setup();
    store.selected.set(active({ artifactRefs: [{ artifactId: 'artifact-1' }] }));
    host.deleteOpen.set(true);
    fixture.detectChanges();
    expect(dialogs()[1].querySelector('#research-delete-report-help')?.textContent).toBe('If you leave this off, the report stays.');
  });

  it('shows "Deleting failed. Nothing changed." and Try again when the delete fails', async () => {
    const { fixture, store, host, dialogs, button, settle } = setup();
    store.selected.set(active());
    vi.spyOn(store, 'delete').mockResolvedValue(false);
    host.deleteOpen.set(true);
    fixture.detectChanges();
    button(dialogs()[1], 'Delete research')!.click();
    await settle();
    const dialog = dialogs()[1];
    expect(host.deleteClosed).toEqual([]);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('Deleting failed. Nothing changed.');
    expect(button(dialog, 'Try again')).toBeTruthy();
  });

  it('names a 403 on Stop or Delete as no access, with no retry and no sign-out', async () => {
    const { fixture, store, host, dialogs, button, settle } = setup();
    const deny = async () => { store.errors.set({ action: RESEARCH_NO_ACCESS_MESSAGE }); return false; };
    vi.spyOn(store, 'cancelResearch').mockImplementation(deny);
    vi.spyOn(store, 'delete').mockImplementation(deny);
    host.stopTarget.set(target);
    fixture.detectChanges();
    button(dialogs()[0], 'Stop research')!.click();
    await settle();
    expect(dialogs()[0].querySelector('[role="alert"]')?.textContent).toContain("You don't have access to this research.");
    expect(button(dialogs()[0], 'Try again')).toBeUndefined();
    expect(button(dialogs()[0], 'Keep running')).toBeTruthy();
    host.stopTarget.set(null);
    store.selected.set(active());
    host.deleteOpen.set(true);
    fixture.detectChanges();
    button(dialogs()[1], 'Delete research')!.click();
    await settle();
    expect(dialogs()[1].querySelector('[role="alert"]')?.textContent).toContain("You don't have access to this research.");
    expect(button(dialogs()[1], 'Try again')).toBeUndefined();
    expect(store.signedOut()).toBe(false);
  });
});
