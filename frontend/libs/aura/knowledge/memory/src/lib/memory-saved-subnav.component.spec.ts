import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { MemorySavedSubnavComponent } from './memory-saved-subnav.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

async function render(inputs: Partial<Pick<MemorySavedSubnavComponent, 'active' | 'reviewCount' | 'reviewCountMore' | 'reviewCountUnavailable'>>) {
  TestBed.configureTestingModule({ imports: [MemorySavedSubnavComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(MemorySavedSubnavComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('MemorySavedSubnavComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('links Saved, To review and Options and marks the current page', async () => {
    const el = await render({ active: 'saved', reviewCount: 4 });
    const links = Array.from(el.querySelectorAll('a'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/memory', '/memory/candidates', '/memory/settings']);
    expect(links[0].getAttribute('aria-current')).toBe('page');
    expect(links[1].getAttribute('aria-current')).toBeNull();
    expect(links[1].textContent).toContain('4');
    expect(links[1].textContent).toContain('4 waiting');
    expect(el.textContent).toContain('What Aura remembers about you.');
  });

  it('shows a dash when the count could not be loaded', async () => {
    const el = await render({ reviewCount: null, reviewCountUnavailable: true });
    expect(el.querySelector('.count')?.textContent).toBe('–');
    expect(el.textContent).toContain('count unavailable');
  });

  it('hides an unknown or zero count and shows a plus when there are more', async () => {
    expect((await render({ reviewCount: null })).querySelector('.count')).toBeNull();
    TestBed.resetTestingModule();
    expect((await render({ reviewCount: 0 })).querySelector('.count')).toBeNull();
    TestBed.resetTestingModule();
    expect((await render({ reviewCount: 50, reviewCountMore: true })).querySelector('.count')?.textContent).toBe('50+');
  });
});
