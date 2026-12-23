import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import type { PersonaProfile } from './persona-models';
import { PersonaListRowsComponent } from './persona-list-rows.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

function profile(id: string, name: string, overrides: Partial<PersonaProfile> = {}, description = `${name} description`): PersonaProfile {
  return {
    id, displayName: name, status: 'active', version: 1, currentRevisionId: `${id}-r1`,
    revisions: [{ id: `${id}-r1`, profileId: id, revision: 1, displayName: name, description, behavioralInstructions: 'Be calm.', status: 'active', createdAt: '2026-11-18T10:00:00Z' }],
    assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false, ...overrides,
  };
}

function setup(personas: PersonaProfile[], selectedId: string | null = null) {
  TestBed.configureTestingModule({ imports: [PersonaListRowsComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(PersonaListRowsComponent);
  fixture.componentRef.setInput('personas', personas);
  fixture.componentRef.setInput('selectedId', selectedId);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { root, rows: Array.from(root.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Personalities"] a')) };
}

describe('PersonaListRowsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('links each row and marks the open one', () => {
    const { rows } = setup([profile('p1', 'Calm and practical'), profile('p2', 'Friendly coach')], 'p2');
    expect(rows.map((row) => row.getAttribute('href'))).toEqual(['/personas/p1', '/personas/p2']);
    expect(rows[0].getAttribute('aria-current')).toBeNull();
    expect(rows[1].getAttribute('aria-current')).toBe('page');
    expect(rows[1].classList.contains('on')).toBe(true);
  });

  it('shows usage, the Turned off pill and a clamped description', () => {
    const long = 'Polite, complete sentences, no contractions. '.repeat(6);
    const { rows } = setup([
      profile('p1', 'Very formal, for letters to the tax office and both landlords', { assignedAgentCount: 2 }, long),
      profile('p2', 'Gentle explainer', { status: 'disabled' }, ''),
    ]);
    expect(rows[0].querySelector('aura-truncate.name')?.getAttribute('title')).toBe('Very formal, for letters to the tax office and both landlords');
    expect(rows[0].querySelector('aura-truncate.desc .clamp')).not.toBeNull();
    expect(rows[0].textContent).toContain('Used by 2 assistants');
    expect(rows[1].querySelector('aura-truncate.desc')).toBeNull();
    expect(rows[1].textContent).toContain('Not used');
    expect(rows[1].querySelector('aura-pill')?.textContent).toContain('Turned off');
  });
});
