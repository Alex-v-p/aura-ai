import '@angular/compiler';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { TabsComponent } from './tabs.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('TabsComponent keyboard model', () => {
  it('roves across enabled tabs and emits the newly selected tab', () => {
    const tabs = new TabsComponent();
    tabs.tabs = [
      { id: 'overview', label: 'Overview' },
      { id: 'advanced', label: 'Advanced', disabled: true },
      { id: 'versions', label: 'Versions' },
    ];
    tabs.activeId = 'overview';
    let selected = '';
    tabs.activeChange.subscribe((id) => { selected = id; });

    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
    tabs.handleKeydown(event);

    expect(event.defaultPrevented).toBe(true);
    expect(selected).toBe('versions');
  });

  it('supports Home and End navigation without selecting disabled tabs', () => {
    const tabs = new TabsComponent();
    tabs.tabs = [
      { id: 'overview', label: 'Overview' },
      { id: 'behavior', label: 'Behavior' },
      { id: 'versions', label: 'Versions', disabled: true },
    ];
    tabs.activeId = 'behavior';
    const selected: string[] = [];
    tabs.activeChange.subscribe((id) => selected.push(id));

    tabs.handleKeydown(new KeyboardEvent('keydown', { key: 'Home', cancelable: true }));
    tabs.activeId = 'overview';
    tabs.handleKeydown(new KeyboardEvent('keydown', { key: 'End', cancelable: true }));

    expect(selected).toEqual(['overview', 'behavior']);
  });
});

describe('TabsComponent rendering', () => {
  afterEach(() => TestBed.resetTestingModule());

  function render(tabs: TabsComponent['tabs'], activeId: string): HTMLElement {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(TabsComponent);
    fixture.componentRef.setInput('tabs', tabs);
    fixture.componentRef.setInput('activeId', activeId);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('keeps the first enabled tab keyboard-reachable when activeId matches no tab', () => {
    const root = render([
      { id: 'advanced', label: 'Advanced', disabled: true },
      { id: 'overview', label: 'Overview' },
      { id: 'versions', label: 'Versions' },
    ], '');
    const tabindexes = Array.from(root.querySelectorAll('[role="tab"]')).map((tab) => tab.getAttribute('tabindex'));
    expect(tabindexes).toEqual(['-1', '0', '-1']);
    expect(root.querySelector('[aria-selected="true"]')).toBeNull();
  });

  it('renders a disabled route tab as a non-link without href', () => {
    const root = render([
      { id: 'files', label: 'Files', route: '/library/files' },
      { id: 'research', label: 'Research', route: '/library/research', disabled: true, count: 3 },
    ], '');
    const links = Array.from(root.querySelectorAll('a'));
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Files']);
    expect(links[0].getAttribute('href')).toBe('/library/files');
    const disabled = root.querySelector('span.tab.is-disabled');
    expect(disabled?.getAttribute('aria-disabled')).toBe('true');
    expect(disabled?.hasAttribute('href')).toBe(false);
    expect(disabled?.textContent).toContain('Research');
    expect(disabled?.querySelector('.tab-count')?.textContent).toBe('3');
  });
});
