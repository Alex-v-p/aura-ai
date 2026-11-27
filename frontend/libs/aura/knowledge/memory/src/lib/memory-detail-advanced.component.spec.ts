import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryDetail } from '@aura/aura-api-client';
import { MemoryDetailAdvancedComponent } from './memory-detail-advanced.component';
import { fakeDetail, fakeRevision } from './memory-detail-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [MemoryDetailAdvancedComponent],
  template: `<aura-memory-detail-advanced [detail]="detail()" [knownTexts]="known" [open]="true" (navigate)="opened.push($event)" />`,
})
class HostComponent {
  readonly detail = signal<MemoryDetail>(fakeDetail());
  readonly known = new Map([['memory-old', 'Prefers flying for trips over 600 km']]);
  readonly opened: string[] = [];
}

function setup(detail: MemoryDetail) {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.detail.set(detail);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}

describe('MemoryDetailAdvancedComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows plain labels and honest empty states', () => {
    const { el } = setup(fakeDetail({ currentRevision: fakeRevision({ kind: 'semantic', confidence: 1 }), revisions: [fakeRevision({ kind: 'semantic', confidence: 1 })] }));
    expect(el.textContent).toContain('Fact');
    expect(el.textContent).toContain('Certain (100%)');
    expect(el.textContent).toContain('No linked memories.');
    expect(el.textContent).toContain('No search index details yet. They appear once memory search is set up.');
    expect(el.textContent).toContain('memory-1');
  });

  it('opens a linked memory by its text', () => {
    const { el, host } = setup(fakeDetail({ relations: [{ type: 'supersedes', memoryId: 'memory-old', createdAt: '2026-11-20T09:00:00Z' }] }));
    const link = [...el.querySelectorAll('button')].find((item) => item.textContent?.includes('Prefers flying'));
    expect(link?.parentElement?.textContent).toContain('Replaces');
    link?.click();
    expect(host.opened).toEqual(['memory-old']);
  });

  it('folds long version and search index lists behind Show all', () => {
    const revisions = Array.from({ length: 5 }, (_, index) => fakeRevision({ id: `r${index + 1}`, revision: index + 1 }));
    const generations = Array.from({ length: 4 }, (_, index) => ({ id: `g${index + 1}`, generation: index + 1, modelId: 'embed-model', modelRevision: null, dimension: 2560, status: 'retired' as const, createdAt: '2026-11-01T09:00:00Z', activatedAt: null }));
    const { el, fixture } = setup(fakeDetail({ currentRevision: revisions[4], revisions, embeddingGenerations: generations }));
    expect(el.textContent).toContain('Version 5 (current)');
    expect(el.textContent).toContain('Show all 5 versions');
    expect(el.textContent).toContain('Show 2 older');
    [...el.querySelectorAll('button')].find((item) => item.textContent?.includes('Show all 5 versions'))?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Version 1, ');
  });
});
