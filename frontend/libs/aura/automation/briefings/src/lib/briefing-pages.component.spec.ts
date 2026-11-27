import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { signal, ɵresolveComponentResources as resolveComponentResources } from '@angular/core';
import { ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentStore } from '@aura/aura/interaction/agents';
import { CalendarStore } from '@aura/aura/integrations/calendar';
import { DocumentsStore } from '@aura/aura/knowledge/documents';
import { BRIEFING_API, type BriefingApi, type BriefingSchedule } from './briefing-models';
import { BriefingsPageComponent } from './briefing-pages.component';

vi.mock('@aura/aura/interaction/agents', () => ({ AgentStore: class AgentStore {}, isBuiltInAuraAgent: () => true }));
vi.mock('@aura/aura/integrations/calendar', () => ({ CalendarStore: class CalendarStore {} }));
vi.mock('@aura/aura/knowledge/documents', () => ({ DocumentsStore: class DocumentsStore {}, documentTypeLabel: () => 'PDF', formatDocumentSize: () => '1 KB' }));
vi.mock('./briefing-api', () => ({ AuraBriefingApi: class AuraBriefingApi {}, BriefingApiError: class BriefingApiError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } } }));

const schedule = { id: 'brs_morning', version: 1, displayName: 'Morning briefing', status: 'active', cadence: { kind: 'daily', localTime: '07:30', timeZone: 'Europe/Berlin' }, sources: { includeReminders: true, calendarIds: [], documentIds: [] }, nextDueAt: null, createdAt: '', updatedAt: '', deletedAt: null } as unknown as BriefingSchedule;

beforeAll(async () => {
  getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
  await resolveComponentResources((url) => Promise.resolve(readFileSync(fileURLToPath(new URL(url, import.meta.url)), 'utf8')));
});

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 5; i += 1) { await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges(); }
}

async function open(url: string) {
  const calendar = { connected: signal(true), calendarsComplete: signal(true), requestState: signal('idle'), error: signal(null), calendars: signal([]), connection: signal({ status: 'connected' }), load: vi.fn(async () => undefined) };
  const documents = { loading: signal(false), error: signal(null), authRequired: signal(false), permissionDenied: signal(false), documents: signal({ items: [], nextCursor: null }), load: vi.fn(async () => undefined) };
  const agents = { activeAgents: () => [], loading: signal(false), load: vi.fn(async () => undefined) };
  const api = { capabilities: vi.fn(async () => ({ cadenceKind: 'daily', memoryEnabled: false, toolsEnabled: false })), list: vi.fn(async () => ({ items: [schedule], nextCursor: null })), get: vi.fn(async () => schedule), occurrences: vi.fn(async () => ({ items: [], nextCursor: null })), occurrence: vi.fn(async () => { throw { status: 404 }; }) } as unknown as BriefingApi;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'briefings', component: BriefingsPageComponent },
        { path: 'briefings/new', component: BriefingsPageComponent },
        { path: 'briefings/:id/occurrences/:occurrenceId', component: BriefingsPageComponent },
        { path: 'briefings/:id', component: BriefingsPageComponent },
      ]),
      { provide: BRIEFING_API, useValue: api }, { provide: AgentStore, useValue: agents }, { provide: CalendarStore, useValue: calendar }, { provide: DocumentsStore, useValue: documents },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  await settle(harness.fixture);
  return { harness, el: harness.routeNativeElement as HTMLElement, router: TestBed.inject(Router) };
}

describe('BriefingsPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the Automations hub header with tabs and the list on /briefings', async () => {
    const { el } = await open('/briefings');
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toBe('Automations');
    expect(Array.from(el.querySelectorAll('aura-tabs a')).map((a) => a.textContent?.trim())).toEqual(['Reminders', 'Briefings', 'Workflows']);
    expect(el.querySelector('aura-briefing-list')).not.toBeNull();
    expect(el.textContent).toContain('Morning briefing');
  });

  it('renders the new-briefing form on /briefings/new', async () => {
    const { el } = await open('/briefings/new');
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('aura-briefing-new-form')).not.toBeNull();
    expect(el.querySelector('aura-briefing-list')).toBeNull();
  });

  it('hands /briefings/:id and the occurrence route to their pages', async () => {
    const detail = await open('/briefings/brs_morning');
    expect(detail.el.querySelector('aura-briefing-detail')).not.toBeNull();
    TestBed.resetTestingModule();
    const occurrence = await open('/briefings/brs_morning/occurrences/occ_1');
    expect(occurrence.el.querySelector('aura-briefing-occurrence')).not.toBeNull();
  });
});
