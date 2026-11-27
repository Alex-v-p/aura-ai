import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ConversationTurn } from '../../conversation-store';
import { ChatSourcesComponent } from './chat-sources.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

function render(turn: ConversationTurn) {
  TestBed.configureTestingModule({ imports: [ChatSourcesComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ChatSourcesComponent);
  fixture.componentRef.setInput('turn', turn);
  fixture.detectChanges();
  return fixture;
}
const web = (i: number) => ({ kind: 'web' as const, sourceId: `s${i}`, label: `Source ${i}`, url: `https://site${i}.example/page`, retrievedAt: '2026-11-01T10:00:00Z', locator: null });

describe('ChatSourcesComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('numbers files, opens web sources in a new tab and links results without raw ids', () => {
    const fixture = render({ id: 'm', role: 'assistant', text: '', citations: [{ documentId: 'doc-1', displayLabel: 'Our contract.pdf', locator: 'page:2' }], webCitations: [web(1), { kind: 'deleted_research', sourceId: 'gone', label: 'Research source deleted' }], taskRefs: [{ taskId: 't-1' }], artifactRefs: [{ artifactId: 'a-1' }] });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a[href="/documents/doc-1"]')?.textContent).toContain('1');
    const external = el.querySelector('a[target="_blank"]') as HTMLAnchorElement;
    expect(external.rel).toContain('noopener');
    expect(external.textContent).toContain('site1.example');
    expect(el.textContent).toContain('Source no longer available');
    expect(el.querySelector('a[href="/tasks/t-1"]')?.textContent).toContain('Open research');
    expect(el.querySelector('a[href="/artifacts/a-1"]')?.textContent).toContain('Open report');
    expect(el.textContent).not.toContain('t-1');
  });

  it('shows 5 web sources, then Show more', () => {
    const fixture = render({ id: 'm', role: 'assistant', text: '', webCitations: Array.from({ length: 12 }, (_, i) => web(i)) });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('a[target="_blank"]')).toHaveLength(5);
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Show 7 more sources')) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('a[target="_blank"]')).toHaveLength(12);
  });
});

describe('ChatSourcesComponent link names and focus', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('gives several research results distinct names, and a single one its plain name', () => {
    const fixture = render({ id: 'm', role: 'assistant', text: '', taskRefs: [{ taskId: 't-1' }], artifactRefs: [{ artifactId: 'a-1' }, { artifactId: 'a-2' }, { artifactId: 'a-3' }] });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a[href="/tasks/t-1"]')?.getAttribute('aria-label')).toBeNull();
    const reports = Array.from(el.querySelectorAll('a[href^="/artifacts/"]')).map((a) => a.getAttribute('aria-label'));
    expect(reports).toEqual(['Open report 1 of 3', 'Open report 2 of 3', 'Open report 3 of 3']);
    expect(el.querySelector('a[href="/artifacts/a-2"]')?.textContent).toContain('Open report');
  });

  it('shows where in a web page the answer came from', () => {
    const fixture = render({ id: 'm', role: 'assistant', text: '', webCitations: [{ ...web(1), locator: 'Section 4' }, web(2)] });
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a[target="_blank"]'));
    expect(links[0].textContent).toContain('Section 4');
    expect(links[0].getAttribute('aria-label')).toBe('Source 1, Section 4, opens in a new tab');
    expect(links[1].getAttribute('aria-label')).toBe('Source 2, opens in a new tab');
  });

  it('moves focus to the destination heading after opening a file or result', async () => {
    const heading = document.createElement('h1');
    heading.id = 'detail-heading';
    document.body.appendChild(heading);
    try {
      const fixture = render({ id: 'm', role: 'assistant', text: '', citations: [{ documentId: 'doc-1', displayLabel: 'Our contract.pdf', locator: 'page:2' }] });
      // Ctrl-click keeps RouterLink from navigating (no routes in this test) while the click handler still runs.
      (fixture.nativeElement as HTMLElement).querySelector('a[href="/documents/doc-1"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      expect(document.activeElement).toBe(heading);
      expect(heading.tabIndex).toBe(-1);
    } finally {
      heading.remove();
    }
  });
});
