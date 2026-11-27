import { Component, Input, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PersonaProfile } from './persona-models';
import { PersonaStore } from './persona-store';
import { PersonaDetailPageComponent } from './persona-detail-page.component';
import { PersonaDetailFormComponent } from './persona-detail-form.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

@Component({ selector: 'aura-persona-detail-form', standalone: true, template: '<p class="stub-form">{{ persona.displayName }}</p><div id="preview"></div><div id="versions"></div>' })
class StubFormComponent {
  @Input() persona!: PersonaProfile;
  @Input() readOnly = false;
  @Input() usedByLoading = false;
  @Input() usedByFailed = false;
}

function profile(id: string, name: string): PersonaProfile {
  return {
    id, displayName: name, status: 'active', version: 1, currentRevisionId: `${id}-r1`,
    revisions: [{ id: `${id}-r1`, profileId: id, revision: 1, displayName: name, description: 'd', behavioralInstructions: 'i', status: 'active', createdAt: '2026-11-18T10:00:00Z' }],
    assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false,
  };
}

function fakeStore() {
  const personas = signal<ReadonlyArray<PersonaProfile>>([]);
  return {
    personas,
    loading: signal(false),
    loadFailed: signal(false),
    notice: signal<string | null>(null),
    detailLoading: signal(false),
    detailError: signal<string | null>(null),
    errorStatus: signal<number | null>(null),
    detailErrorStatus: signal<number | null>(null),
    lastFailureStatus: signal<number | null>(null),
    load: vi.fn(() => Promise.resolve()),
    loadDetail: vi.fn(() => Promise.resolve()),
    retryDetail: vi.fn(() => Promise.resolve()),
    invalidatePreview: vi.fn(),
    find: (id: string) => personas().find((item) => item.id === id),
  };
}

function setup(configure: (store: ReturnType<typeof fakeStore>) => void = () => undefined, id = 'p1', fragment: string | null = null) {
  const store = fakeStore();
  configure(store);
  TestBed.configureTestingModule({
    imports: [PersonaDetailPageComponent],
    providers: [
      provideRouter([]),
      { provide: PersonaStore, useValue: store },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id })), fragment: of(fragment), snapshot: { paramMap: convertToParamMap({ id }), fragment } } },
    ],
  });
  TestBed.overrideComponent(PersonaDetailPageComponent, { remove: { imports: [PersonaDetailFormComponent] }, add: { imports: [StubFormComponent] } });
  const fixture = TestBed.createComponent(PersonaDetailPageComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  TestBed.tick();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, store };
}

const text = (root: HTMLElement): string => (root.textContent ?? '').replace(/\s+/g, ' ');

describe('PersonaDetailPageComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

  it('loads the detail and shows it beside the list with the row selected', () => {
    const { root, store } = setup((s) => s.personas.set([profile('p1', 'Calm and practical'), profile('p2', 'Friendly coach')]));
    expect(store.loadDetail).toHaveBeenCalledWith('p1');
    expect(root.querySelector('.stub-form')?.textContent).toBe('Calm and practical');
    const current = root.querySelector('nav[aria-label="Personalities"] a[aria-current="page"]');
    expect(current?.getAttribute('href')).toBe('/personas/p1');
    expect(root.querySelector('a.back')?.getAttribute('href')).toBe('/personas');
    expect(root.querySelector('a.back')?.textContent).toContain('All personalities');
  });

  it('keeps the same form when only the version changes', () => {
    const { fixture, root, store } = setup((s) => s.personas.set([profile('p1', 'Calm and practical')]));
    const first = root.querySelector('aura-persona-detail-form');
    store.personas.set([{ ...profile('p1', 'Calm and practical'), version: 2 }]);
    fixture.detectChanges();
    expect(root.querySelector('aura-persona-detail-form')).toBe(first);
  });

  it.each(['versions', 'preview'])('scrolls to #%s from a deep link', async (fragment) => {
    const scrolled: string[] = [];
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value(this: HTMLElement) { scrolled.push(this.id); } });
    setup((s) => s.personas.set([profile('p1', 'Calm and practical')]), 'p1', fragment);
    await new Promise((resolve) => setTimeout(resolve));
    expect(scrolled).toContain(fragment);
  });

  it('shows a skeleton while loading', () => {
    const { root } = setup((s) => s.detailLoading.set(true));
    expect(text(root)).toContain('Loading this personality');
    expect(root.querySelector('aura-loading-state [role="status"]')?.textContent).toContain('Loading');
  });

  it('says when the personality does not exist', () => {
    const { root } = setup((s) => { s.personas.set([profile('p2', 'Friendly coach')]); s.detailError.set('Persona not found.'); s.detailErrorStatus.set(404); });
    expect(text(root)).toContain("We can't find this personality");
    expect(text(root)).toContain('Back to Personalities');
  });

  it('offers Try again and Back when it could not load', () => {
    const { root, store } = setup((s) => { s.detailError.set('We could not complete that configuration change.'); s.detailErrorStatus.set(503); });
    expect(text(root)).toContain("Couldn't load this personality");
    Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('Try again'))?.click();
    expect(store.load).toHaveBeenCalled();
    expect(store.retryDetail).toHaveBeenCalledWith('p1');
  });

  it('shows no retry on 403', () => {
    const { root } = setup((s) => { s.loadFailed.set(true); s.detailErrorStatus.set(403); });
    expect(text(root)).toContain("You can't open this personality");
    expect(text(root)).not.toContain('Try again');
  });
});
