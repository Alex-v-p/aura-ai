import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PersonaProfile, PersonaRevision } from './persona-models';
import { PersonaVersionsComponent, versionDate, versionSavedLabel } from './persona-versions.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

beforeAll(() => {
  // jsdom has no <dialog> modal API.
  const proto = HTMLDialogElement.prototype as HTMLDialogElement & { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  if (typeof proto.close !== 'function') proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});

const year = new Date().getFullYear();
function revision(n: number, instructions: string, overrides: Partial<PersonaRevision> = {}): PersonaRevision {
  return { id: `rev-${n}`, profileId: 'p1', revision: n, displayName: 'Calm and practical', description: 'Short answers.', behavioralInstructions: instructions, status: 'active', createdAt: `${year}-0${Math.min(n, 9)}-14T10:00:00Z`, ...overrides };
}
function profile(revisions: PersonaRevision[]): PersonaProfile {
  return { id: 'p1', displayName: 'Calm and practical', status: 'active', version: revisions.length, currentRevisionId: revisions.at(-1)?.id ?? '', revisions, assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false };
}

@Component({
  standalone: true,
  imports: [PersonaVersionsComponent],
  template: `<aura-persona-versions [persona]="persona()" [loading]="loading()" [error]="error()" (retry)="retries = retries + 1" />`,
})
class HostComponent {
  readonly persona = signal<PersonaProfile | null>(profile([
    revision(1, 'Be warm and encouraging. Celebrate small wins.'),
    revision(2, 'Be calm and plain-spoken. Lead with the answer, then give steps. Keep a friendly tone.'),
    revision(3, 'Be calm and plain-spoken. Lead with the answer in one or two sentences, then give steps. Avoid filler.'),
  ]));
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  retries = 0;
}

function setup() {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
  return { fixture, root, button };
}

describe('PersonaVersionsComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('lists versions newest first with the current one marked', () => {
    const { root } = setup();
    const rows = Array.from(root.querySelectorAll('li[data-version]'));
    expect(rows.map((r) => r.getAttribute('data-version'))).toEqual(['3', '2', '1']);
    expect(rows[0].textContent).toContain('Current');
    expect(rows[0].querySelector('details')).toBeNull();
    expect(rows[2].textContent).toContain('Created 14 Jan');
  });

  it('opens an older row to show how it talked then', () => {
    const { root } = setup();
    const details = root.querySelector('li[data-version="2"] details') as HTMLDetailsElement;
    expect(details.querySelector('.how-text')?.textContent).toContain('Keep a friendly tone.');
    expect(details.querySelector('summary')?.textContent).toContain('Version 2');
  });

  it('says when there is only one version and hides Compare', () => {
    const { root, fixture, button } = setup();
    fixture.componentInstance.persona.set(profile([revision(1, 'Be kind.')]));
    fixture.detectChanges();
    expect(root.textContent).toContain('Only one version so far.');
    expect(button('Compare versions')).toBeUndefined();
  });

  it('shows a skeleton while loading and an inline retry on error', () => {
    const { root, fixture, button } = setup();
    fixture.componentInstance.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('[data-persona-versions]')?.getAttribute('aria-busy')).toBe('true');
    expect(root.textContent).toContain('Loading versions…');
    fixture.componentInstance.loading.set(false);
    fixture.componentInstance.error.set('boom');
    fixture.detectChanges();
    expect(root.querySelector('[data-versions-error]')?.textContent).toContain("Couldn't load history.");
    button('Try again')?.click();
    expect(fixture.componentInstance.retries).toBe(1);
  });

  it('pages long histories 50 at a time', () => {
    const { root, fixture, button } = setup();
    fixture.componentInstance.persona.set(profile(Array.from({ length: 120 }, (_, i) => revision(i + 1, `Text ${i + 1}`))));
    fixture.detectChanges();
    expect(root.querySelectorAll('li[data-version]')).toHaveLength(50);
    expect(root.textContent).toContain('Version 120');
    button('Load more')?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('li[data-version]')).toHaveLength(100);
  });

  it('compares the previous and current version with highlighted changes', () => {
    const { root, fixture, button } = setup();
    button('Compare versions')?.click();
    fixture.detectChanges();
    const dialog = root.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    const selects = dialog.querySelectorAll('select');
    expect(selects[0].value).toBe('rev-2');
    expect(selects[1].value).toBe('rev-3');
    const cols = dialog.querySelectorAll('.colx');
    const removed = Array.from(cols[0].querySelectorAll('del')).map((d) => d.textContent).join('|');
    const added = Array.from(cols[1].querySelectorAll('ins')).map((d) => d.textContent).join('|');
    expect(removed).toContain('Keep a friendly tone');
    expect(removed).toContain('[Removed:');
    expect(added).toContain('in one or two sentences');
    expect(cols[0].textContent?.replace(/\[Removed: |\]/g, '')).toBe('Version 2 · How it talks Be calm and plain-spoken. Lead with the answer, then give steps. Keep a friendly tone.');
    expect(cols[1].textContent).toContain('Current');
    expect(dialog.querySelector('[data-compare-legend]')?.textContent).toContain('Name and description: no change.');
    expect(cols[0].getAttribute('tabindex')).toBe('0');
  });

  it('asks for two different versions', () => {
    const { root, fixture, button } = setup();
    button('Compare versions')?.click();
    fixture.detectChanges();
    const select = root.querySelectorAll('dialog select')[0] as HTMLSelectElement;
    select.value = 'rev-3';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(root.querySelector('dialog')?.textContent).toContain('Pick two different versions.');
    expect(root.querySelector('dialog .colx')).toBeNull();
    select.value = '';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(root.querySelector('dialog')?.textContent).toContain('Pick two versions.');
  });

  it('closes the compare panel', () => {
    const { root, fixture, button } = setup();
    button('Compare versions')?.click();
    fixture.detectChanges();
    button('Close')?.click();
    fixture.detectChanges();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });
});

describe('version dates', () => {
  it('formats short dates and adds the year for other years', () => {
    const now = new Date(`${year}-11-20T00:00:00Z`);
    expect(versionDate(`${year}-11-18T12:00:00Z`, now)).toBe('18 Nov');
    expect(versionDate(`${year - 1}-10-02T12:00:00Z`, now)).toBe(`2 Oct ${year - 1}`);
    expect(versionDate('nope', now)).toBe('');
    expect(versionSavedLabel(revision(1, 'x', { createdAt: `${year}-09-14T12:00:00Z` }), now)).toBe('Created 14 Sep');
    expect(versionSavedLabel(revision(2, 'x', { createdAt: `${year}-10-02T12:00:00Z` }), now)).toBe('Saved 2 Oct');
  });
});
