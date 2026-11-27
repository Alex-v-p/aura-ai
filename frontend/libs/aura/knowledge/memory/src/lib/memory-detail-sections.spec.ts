import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryDetail, MemoryProvenance } from '@aura/aura-api-client';
import { MemoryDetailBannerComponent } from './memory-detail-banner.component';
import { MemoryDetailInfoComponent } from './memory-detail-info.component';
import { fakeDetail, fakeRevision } from './memory-detail-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [MemoryDetailBannerComponent, MemoryDetailInfoComponent],
  template: `
    <aura-memory-detail-banner [detail]="detail()" (turnBackOn)="turnBackOn = turnBackOn + 1" />
    <aura-memory-detail-info [detail]="detail()" scopeLabel="All my assistants" />
  `,
})
class HostComponent {
  readonly detail = signal<MemoryDetail>(fakeDetail());
  turnBackOn = 0;
}

function setup(detail: MemoryDetail) {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.detail.set(detail);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance, banner: fixture.nativeElement.querySelector('aura-memory-detail-banner') as HTMLElement, info: fixture.nativeElement.querySelector('aura-memory-detail-info') as HTMLElement };
}

const source = (n: number, type: MemoryProvenance['type'], evidence: string | null): MemoryProvenance => ({
  id: `source-${n}`, memoryRevisionId: 'revision-1', type, sourceId: `src-${n}`, sourceContentDigest: null, evidence, observedAt: null, createdAt: '2026-11-12T09:00:00Z',
});

describe('MemoryDetailBannerComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows nothing for an active memory', () => {
    expect(setup(fakeDetail()).banner.textContent?.trim()).toBe('');
  });

  it('explains a turned-off memory and offers Turn back on', () => {
    const { banner, host } = setup(fakeDetail({ status: 'disabled' }));
    expect(banner.textContent).toContain('Turned off');
    expect(banner.textContent).toContain('Nothing was deleted.');
    (banner.querySelector('button') as HTMLButtonElement).click();
    expect(host.turnBackOn).toBe(1);
  });

  it('dates an archived memory and offers no button of its own', () => {
    const { banner } = setup(fakeDetail({ status: 'archived', archivedAt: '2026-11-21T09:00:00Z' }));
    expect(banner.textContent).toContain('Archived on 21 Nov');
    expect(banner.querySelector('button')).toBeNull();
  });

  it('uses plain words for replaced and contradicted memories', () => {
    expect(setup(fakeDetail({ status: 'superseded' })).banner.textContent).toContain('A newer memory replaces this one');
    TestBed.resetTestingModule();
    expect(setup(fakeDetail({ status: 'disputed' })).banner.textContent).toContain('Another memory says otherwise.');
  });
});

describe('MemoryDetailInfoComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows who can use it, plain source titles and an honest note for chats', () => {
    const { info } = setup(fakeDetail({ pinned: true, provenance: [source(1, 'conversation_message', 'Book the train again'), source(2, 'manual', null)] }));
    expect(info.textContent).toContain('All my assistants');
    expect(info.textContent).toContain('Kept until you unpin it');
    expect(info.textContent).toContain('From one of your chats');
    expect(info.textContent).toContain('"Book the train again"');
    expect(info.textContent).toContain("Aura can't show which chat this came from yet.");
    expect(info.textContent).toContain('Added by you');
    expect(info.textContent).toContain("The exact words weren't kept.");
  });

  it('says so when there is no source', () => {
    expect(setup(fakeDetail()).info.textContent).toContain('Aura has no record of where this came from.');
  });

  it('folds sources and history after two', () => {
    const revisions = [1, 2, 3, 4].map((n) => fakeRevision({ id: `r${n}`, revision: n, content: `Text ${n}`, correctionReason: n > 1 ? `Reason ${n}` : null }));
    const { info, fixture } = setup(fakeDetail({ currentRevision: revisions[3], revisions, provenance: [1, 2, 3, 4, 5].map((n) => source(n, 'manual', `Quote ${n}`)) }));
    expect(info.textContent).toContain('Show 3 more sources');
    expect(info.textContent).toContain('Show 2 earlier changes');
    expect(info.textContent).toContain('Why: "Reason 4"');
    expect(info.textContent).toContain('"Text 3"');
    expect(info.textContent).not.toContain('Quote 5');
    [...info.querySelectorAll('button')].forEach((button) => button.click());
    fixture.detectChanges();
    expect(info.textContent).toContain('Quote 5');
    expect(info.textContent).toContain('Saved ·');
  });
});
