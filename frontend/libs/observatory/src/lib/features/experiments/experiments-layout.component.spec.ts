import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { ALL_EXPERIMENTS_SECTIONS } from './experiments-sections';

function render(inputs: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ObsExperimentsLayoutComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('ObsExperimentsLayoutComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('frames the hub with one h1 and a back link to More', () => {
    const el = render({ heading: 'Experiments and baselines', section: 'overview' });
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent).toContain('Experiments and baselines');
    const back = el.querySelector('a.back') as HTMLAnchorElement;
    expect(back.textContent).toContain('Back to More');
    expect(back.getAttribute('href')).toBe('/more');
  });

  it('links every section, marks the current one and backs up to the hub', () => {
    const el = render({ heading: 'Baselines', section: 'baselines' });
    expect(el.querySelector('a.back')?.textContent).toContain('Back to Experiments and baselines');
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('nav a.section-link'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual(ALL_EXPERIMENTS_SECTIONS.map((section) => section.route));
    const current = el.querySelector('nav [aria-current="page"]');
    expect(current?.textContent).toContain('Baselines');
    expect(el.querySelector('label[for="exp-section-picker"]')?.textContent).toContain('Section');
    const picked = (el.querySelector('#exp-section-picker') as HTMLSelectElement).selectedOptions[0];
    expect(picked.textContent).toContain('Baselines');
  });

  it('includes the setup pages built in eval-setup', () => {
    const routes = ALL_EXPERIMENTS_SECTIONS.map((section) => section.route);
    for (const path of ['datasets', 'suites', 'judges', 'jobs', 'artifacts', 'reviews', 'qualification']) {
      expect(routes).toContain(`/more/experiments/${path}`);
    }
  });
});
