import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PersonaProfile } from './persona-models';
import { PersonaStore } from './persona-store';
import { PersonaListLayoutComponent, type PersonaListView } from './persona-list-layout.component';
import { PersonaDetailActionTracker } from './persona-detail-action';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

function profile(id: string, name: string): PersonaProfile {
  return {
    id, displayName: name, status: 'active', version: 1, currentRevisionId: `${id}-r1`,
    revisions: [{ id: `${id}-r1`, profileId: id, revision: 1, displayName: name, description: 'd', behavioralInstructions: 'i', status: 'active', createdAt: '2026-11-18T10:00:00Z' }],
    assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false,
  };
}

@Component({
  standalone: true,
  imports: [PersonaListLayoutComponent],
  template: `<aura-persona-list-layout [view]="view()" [selectedId]="selected()"><p class="pane-content">Pane</p></aura-persona-list-layout>`,
})
class HostComponent {
  readonly view = signal<PersonaListView>('list');
  readonly selected = signal<string | null>(null);
}

function fakeStore() {
  return {
    personas: signal<ReadonlyArray<PersonaProfile>>([profile('p1', 'Calm and practical')]),
    loading: signal(false),
    loadFailed: signal(false),
    notice: signal<string | null>(null),
    errorStatus: signal<number | null>(null),
    detailErrorStatus: signal<number | null>(null),
    lastFailureStatus: signal<number | null>(null),
    load: vi.fn(() => Promise.resolve()),
  };
}

function setup(configure: (store: ReturnType<typeof fakeStore>, host: HostComponent) => void = () => undefined) {
  const store = fakeStore();
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideRouter([]), { provide: PersonaStore, useValue: store }] });
  const fixture = TestBed.createComponent(HostComponent);
  configure(store, fixture.componentInstance);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const text = (): string => (root.textContent ?? '').replace(/\s+/g, ' ');
  const link = (label: string) => Array.from(root.querySelectorAll('a')).find((a) => a.textContent?.includes(label));
  return { fixture, root, store, text, link };
}

describe('PersonaListLayoutComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('puts the list beside the projected pane, with the phone back link only in the detail view', () => {
    const { root, fixture, link } = setup();
    expect(root.querySelector('.grid.view-list .list-col aura-persona-list-rows')).not.toBeNull();
    expect(root.querySelector('.pane .pane-content')).not.toBeNull();
    expect(root.querySelector('a.back')).toBeNull();
    fixture.componentInstance.view.set('detail');
    fixture.componentInstance.selected.set('p1');
    fixture.detectChanges();
    expect(root.querySelector('.grid.view-detail')).not.toBeNull();
    expect(link('All personalities')?.getAttribute('href')).toBe('/personas');
    expect(root.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/personas/p1');
    expect(root.querySelector('.intro.hide-phone')).not.toBeNull();
  });

  it('drops the list column in the detail view when the list failed, keeping the pane', () => {
    const { root } = setup((store, host) => { host.view.set('detail'); store.loadFailed.set(true); store.personas.set([]); });
    expect(root.querySelector('.grid.single')).not.toBeNull();
    expect(root.querySelector('.list-col')).toBeNull();
    expect(root.querySelector('.pane-content')).not.toBeNull();
    expect(root.textContent).not.toContain("Personalities couldn't load");
  });

  it('keeps New personality after a failed load and hides it only on 403', () => {
    const failed = setup((store) => { store.loadFailed.set(true); store.errorStatus.set(500); });
    expect(failed.link('New personality')).toBeDefined();
    TestBed.resetTestingModule();
    const forbidden = setup((store) => { store.loadFailed.set(true); store.errorStatus.set(403); });
    expect(forbidden.link('New personality')).toBeUndefined();
    expect(forbidden.text()).toContain("You can't see personalities");
  });

  it('names the action that got a 403', () => {
    const { text } = setup((store, host) => {
      host.view.set('detail');
      TestBed.inject(PersonaDetailActionTracker).start('turn-off');
      store.loadFailed.set(true);
      store.lastFailureStatus.set(403);
    });
    expect(text()).toContain("You can't turn this personality off");
    TestBed.resetTestingModule();
    const opened = setup((store, host) => { host.view.set('detail'); store.detailErrorStatus.set(403); });
    expect(opened.text()).toContain("You can't open this personality");
  });

  it('links Sign in again to the login page with a return path on 401', () => {
    const { link, text } = setup((store) => { store.loadFailed.set(true); store.lastFailureStatus.set(401); });
    expect(text()).toContain('Your session ended');
    const href = link('Sign in again')?.getAttribute('href') ?? '';
    expect(href.startsWith('/api/v1/auth/login?return_to=')).toBe(true);
    expect(decodeURIComponent(href.split('return_to=')[1])).toBe(window.location.pathname + window.location.search);
  });
});
