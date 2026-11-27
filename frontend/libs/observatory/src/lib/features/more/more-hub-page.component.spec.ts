import { getTestBed, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MORE_HUB_CARDS } from './more-hub-cards';
import { ObsMoreHubPageComponent } from './more-hub-page.component';

describe('More hub', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('lists the eight tools with their routes and the old page each one replaces', () => {
    expect(MORE_HUB_CARDS.map((card) => card.route)).toEqual(['/more/charts', '/more/compare', '/more/replay', '/more/experiments', '/more/alerts', '/more/parts', '/more/automations', '/more/storage']);
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ObsMoreHubPageComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('h1')?.textContent).toContain('More');
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('a.card'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual(MORE_HUB_CARDS.map((card) => card.route));
    expect(links[0].textContent).toContain('Was: Analytics, saved queries');
    expect(links[7].textContent).toContain('Always asks you to type to confirm.');
    const replay = links.find((link) => link.getAttribute('href') === '/more/replay');
    expect(replay?.textContent).toContain('Replay a chat');
    expect(replay?.textContent).toContain('Step through one chat turn by turn: each answer, model call, tool use and approval, with timing, tokens and cost.');
    expect(replay?.textContent).toContain('Was: New');
    const titleId = links[0].getAttribute('aria-labelledby');
    expect(root.querySelector(`#${titleId}`)?.textContent).toBe('Activity charts');
    expect(root.textContent).toContain('Old links still work');
  });
});
