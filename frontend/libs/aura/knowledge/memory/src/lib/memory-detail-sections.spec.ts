import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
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
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.detail.set(detail);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance, banner: fixture.nativeElement.querySelector('aura-memory-detail-banner') as HTMLElement, info: fixture.nativeElement.querySelector('aura-memory-detail-info') as HTMLElement };
}

const source = (n: number, type: MemoryProvenance['type'], evidence: string | null, overrides: Partial<MemoryProvenance> = {}): MemoryProvenance => ({
  id: `source-${n}`, memoryRevisionId: 'revision-1', type, sourceId: `src-${n}`, sourceContentDigest: null, evidence, observedAt: null, createdAt: '2026-11-12T09:00:00Z', ...overrides,
});

/** The "Where it came from" value in the top list, or null when the row is left out. */
function whereFrom(info: HTMLElement): HTMLElement | null {
  const term = [...info.querySelectorAll('dt')].find((dt) => dt.textContent?.trim() === 'Where it came from');
  return (term?.nextElementSibling as HTMLElement | null) ?? null;
}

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
    expect(info.textContent).toContain('From a chat');
    expect(info.textContent).toContain('"Book the train again"');
    expect(info.textContent).toContain("Aura can't show which chat this came from yet.");
    expect(info.textContent).toContain('Added by you');
    expect(info.textContent).toContain("The exact words weren't kept.");
  });

  it('says so when there is no source, and leaves out Where it came from', () => {
    const { info } = setup(fakeDetail());
    expect(info.textContent).toContain('Aura has no record of where this came from.');
    expect(whereFrom(info)).toBeNull();
  });

  it('shows where a chat memory came from with a link to the chat at the message', () => {
    const { info } = setup(fakeDetail({
      source: { type: 'conversation_message', conversationId: 'chat-7', messageId: 'msg-3', runId: null, observedAt: '2026-11-12T09:00:00Z' },
    }));
    const value = whereFrom(info) as HTMLElement;
    expect(value.textContent).toContain('From a chat · 12 Nov');
    const link = value.querySelector('a') as HTMLAnchorElement;
    expect(link.textContent?.trim()).toBe('Open the chat');
    expect(link.getAttribute('href')).toBe('/conversation/chat-7?message=msg-3');
    expect(info.querySelector('.hist')?.textContent).toContain('Saved from a chat ·');
  });

  it('shows Added by you without a link for a memory you added', () => {
    const { info } = setup(fakeDetail({
      source: { type: 'manual', conversationId: null, messageId: null, runId: null, observedAt: '2026-11-12T09:00:00Z' },
    }));
    const value = whereFrom(info) as HTMLElement;
    expect(value.textContent).toContain('Added by you · 12 Nov');
    expect(value.querySelector('a')).toBeNull();
  });

  it('falls back to the earliest source when the memory has no source of its own', () => {
    const { info } = setup(fakeDetail({
      provenance: [
        source(1, 'manual', 'Later note', { createdAt: '2026-11-20T09:00:00Z' }),
        source(2, 'conversation_message', 'Book the train again', { conversationId: 'chat-1', createdAt: '2026-11-02T09:00:00Z' }),
      ],
    }));
    const value = whereFrom(info) as HTMLElement;
    expect(value.textContent).toContain('From a chat · 2 Nov');
    expect(value.querySelector('a')?.getAttribute('href')).toBe('/conversation/chat-1');
  });

  it('offers Open the chat on each source card that knows its chat', () => {
    const { info } = setup(fakeDetail({
      provenance: [
        source(1, 'conversation_message', 'Book the train again', { conversationId: 'chat-7', messageId: 'msg-3' }),
        source(2, 'conversation_message', 'Window seat please'),
      ],
    }));
    const cards = [...info.querySelectorAll('.src')] as HTMLElement[];
    expect(cards[0].querySelector('a')?.getAttribute('href')).toBe('/conversation/chat-7?message=msg-3');
    expect(cards[0].textContent).not.toContain("Aura can't show which chat");
    expect(cards[1].querySelector('a')).toBeNull();
    expect(cards[1].textContent).toContain("Aura can't show which chat this came from yet.");
  });

  it('labels later versions Edited by you and hides the default reason', () => {
    const revisions = [
      fakeRevision({ id: 'r1', revision: 1, content: 'Text 1' }),
      fakeRevision({ id: 'r2', revision: 2, content: 'Text 2', correctionReason: 'Edited by you' }),
    ];
    const { info } = setup(fakeDetail({ currentRevision: revisions[1], revisions }));
    expect(info.textContent).toContain('Edited by you ·');
    expect(info.textContent).not.toContain('Why:');
    expect(info.textContent).not.toContain('Corrected by you');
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
