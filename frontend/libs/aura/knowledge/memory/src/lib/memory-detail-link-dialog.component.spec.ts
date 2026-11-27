import { Component, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemorySummary } from '@aura/aura-api-client';
import { MemoryDetailActions } from './memory-detail-actions.service';
import { MemoryDetailLinkDialogComponent, type MemoryLinkChoice } from './memory-detail-link-dialog.component';
import { fakeDetail, fakeSummary } from './memory-detail-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [MemoryDetailLinkDialogComponent],
  template: `<aura-memory-detail-link-dialog [open]="true" [detail]="detail" [error]="error()" (link)="links.push($event)" (cancelled)="cancelled = cancelled + 1" />`,
})
class HostComponent {
  readonly detail = fakeDetail({ currentRevision: { ...fakeDetail().currentRevision, content: 'Budget for a new e-bike is about 2,500' } });
  readonly error = signal(false);
  readonly links: MemoryLinkChoice[] = [];
  cancelled = 0;
}

async function setup(search: (query: string) => Promise<ReadonlyArray<MemorySummary>>) {
  const actions = { search: vi.fn(search) };
  TestBed.configureTestingModule({ imports: [HostComponent] });
  TestBed.overrideComponent(MemoryDetailLinkDialogComponent, { set: { providers: [{ provide: MemoryDetailActions, useValue: actions }] } });
  const fixture = TestBed.createComponent(HostComponent);
  await settle(fixture);
  return { fixture, host: fixture.componentInstance, actions };
}

async function settle(fixture: ComponentFixture<HostComponent>): Promise<void> {
  for (let i = 0; i < 3; i++) { fixture.detectChanges(); await fixture.whenStable(); await new Promise((resolve) => setTimeout(resolve)); }
  fixture.detectChanges();
}

const body = () => document.body;
const linkButton = () => [...body().querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Link') as HTMLButtonElement;

describe('MemoryDetailLinkDialogComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('lists memories in the same scope and links the chosen one as Replaces by default', async () => {
    const other = fakeSummary('memory-2', 'Budget for an e-bike is up to 3,000');
    const { host, actions, fixture } = await setup(async () => [other]);
    expect(actions.search).toHaveBeenCalledWith('', { type: 'user' }, 'memory-1');
    expect(body().textContent).toContain('Replaces');
    expect(body().textContent).toContain("They can't both be true");
    expect(linkButton().disabled).toBe(true);
    body().querySelector<HTMLInputElement>('input[name="memory-link-target"]')?.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    linkButton().click();
    expect(host.links).toEqual([{ kind: 'superseded', target: other }]);
  });

  it('links as Contradicts when chosen', async () => {
    const other = fakeSummary('memory-2', 'Wants a mid-drive motor');
    const { host, fixture } = await setup(async () => [other]);
    body().querySelector<HTMLInputElement>('input[value="disputed"]')?.dispatchEvent(new Event('change'));
    body().querySelector<HTMLInputElement>('input[name="memory-link-target"]')?.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    linkButton().click();
    expect(host.links[0].kind).toBe('disputed');
  });

  it('says when nothing matches a search', async () => {
    const { actions, fixture } = await setup(async () => []);
    const search = body().querySelector<HTMLInputElement>('#memory-link-search');
    if (!search) throw new Error('missing search');
    search.value = 'scooter';
    search.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle(fixture);
    expect(actions.search).toHaveBeenLastCalledWith('scooter', { type: 'user' }, 'memory-1');
    expect(body().textContent).toContain('No memories match "scooter". Try another word.');
  });

  it('offers Try again when the search fails', async () => {
    const { fixture } = await setup(async () => { throw new Error('offline'); });
    await settle(fixture);
    expect(body().textContent).toContain("Couldn't search your memories");
  });

  it('keeps the choice and explains a failed link', async () => {
    const { host, fixture } = await setup(async () => [fakeSummary('memory-2', 'Other')]);
    host.error.set(true);
    await settle(fixture);
    expect(body().textContent).toContain("Couldn't link these memories");
    expect(body().textContent).toContain('Your choice is kept. Try again.');
  });
});
