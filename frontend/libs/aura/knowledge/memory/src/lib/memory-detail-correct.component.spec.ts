import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AuraPreferencesService } from '@aura/shared/ui';
import { correctDraftFrom, MemoryDetailCorrectComponent, type MemoryCorrectDraft } from './memory-detail-correct.component';
import { fakeRevision } from './memory-detail-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [MemoryDetailCorrectComponent],
  template: `<aura-memory-detail-correct [draft]="draft()" (draftChange)="draft.set($event)" [saving]="saving()" [error]="error()" [conflict]="conflict()"
    (save)="saved.push($event)" (cancelled)="cancelled = cancelled + 1" (reloadLatest)="reloads = reloads + 1" />`,
})
class HostComponent {
  readonly draft = signal<MemoryCorrectDraft>(correctDraftFrom(fakeRevision({ confidence: 0.92 })));
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly conflict = signal(false);
  readonly saved: MemoryCorrectDraft[] = [];
  cancelled = 0;
  reloads = 0;
}

async function setup(technical = false) {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  TestBed.inject(AuraPreferencesService).setShowTechnicalDetails(technical);
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, host: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}

function type(el: HTMLTextAreaElement | HTMLInputElement, value: string): void { el.value = value; el.dispatchEvent(new Event('input')); }

describe('MemoryDetailCorrectComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('starts with the current text and an empty reason, and needs the reason to save', async () => {
    const { el, host, fixture } = await setup();
    const [content, reason] = [...el.querySelectorAll('textarea')];
    expect(content.value).toBe('Prefers trains over short flights');
    expect(reason.value).toBe('');
    expect(el.textContent).toContain('Kept in History so you can see what changed.');
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Add a reason to save.');
    expect(host.saved).toHaveLength(0);
    type(reason, 'Also for work trips');
    fixture.detectChanges();
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    expect(host.saved[0]).toEqual(expect.objectContaining({ reason: 'Also for work trips', content: 'Prefers trains over short flights' }));
  });

  it('offers word choices in Advanced and keeps an exact current value', async () => {
    const { el } = await setup();
    const sure = el.querySelector<HTMLSelectElement>('select[name="confidence"]');
    expect([...(sure?.options ?? [])].map((option) => option.textContent?.trim())).toEqual(['Very sure, 92% (current)', 'Very sure', 'Fairly sure', 'Not sure']);
    expect([...(el.querySelector<HTMLSelectElement>('select[name="kind"]')?.options ?? [])].map((option) => option.textContent?.trim())).toEqual(['Preference', 'Fact', 'Event', 'How-to']);
  });

  it('shows exact number fields with technical details on', async () => {
    const { el, host, fixture } = await setup(true);
    const field = el.querySelector<HTMLInputElement>('input[name="importance"]');
    expect(field?.type).toBe('number');
    if (!field) return;
    field.value = '0.33';
    field.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(host.draft().importance).toBe(0.33);
  });

  it('keeps the text and offers to load the latest version after a conflict', async () => {
    const { el, host, fixture } = await setup();
    host.error.set('Someone changed this memory a moment ago.');
    host.conflict.set(true);
    fixture.detectChanges();
    expect(el.textContent).toContain("Couldn't save your correction");
    expect(el.querySelector('button[type="submit"]')?.textContent).toContain('Try again');
    [...el.querySelectorAll('button')].find((item) => item.textContent?.includes('Load the latest version'))?.click();
    expect(host.reloads).toBe(1);
  });

  it('shows Saving… while saving', async () => {
    const { el, host, fixture } = await setup();
    host.saving.set(true);
    fixture.detectChanges();
    const submit = el.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submit?.textContent).toContain('Saving…');
    expect(submit?.disabled).toBe(true);
  });
});
