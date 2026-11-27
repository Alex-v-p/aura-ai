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
  const opened: string[] = [];
  fixture.componentInstance.openSource.subscribe((key) => opened.push(key));
  fixture.detectChanges();
  return { fixture, opened, el: fixture.nativeElement as HTMLElement };
}
const web = (i: number) => ({ kind: 'web' as const, sourceId: `s${i}`, label: `Source ${i}`, url: `https://site${i}.example/page`, retrievedAt: '2026-11-01T10:00:00Z', locator: null });
const webRows = (el: HTMLElement): HTMLButtonElement[] => Array.from(el.querySelectorAll<HTMLButtonElement>('button.web-row'));

describe('ChatSourcesComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('numbers files, then web sources, opens each in the sources panel and links results without raw ids', () => {
    const { el, opened } = render({ id: 'm', role: 'assistant', text: '', citations: [{ documentId: 'doc-1', displayLabel: 'Our contract.pdf', locator: 'page:2' }], webCitations: [web(1), { kind: 'deleted_research', sourceId: 'gone', label: 'Research source deleted' }], taskRefs: [{ taskId: 't-1' }], artifactRefs: [{ artifactId: 'a-1' }] });
    const chip = el.querySelector('button.chip') as HTMLButtonElement;
    expect(chip.type).toBe('button');
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
    expect(chip.textContent).toContain('1');
    expect(chip.getAttribute('aria-label')).toBe('Source 1: Our contract.pdf, page 2. Show the passage');
    chip.click();

    const [row] = webRows(el);
    expect(row.querySelector('.cite')?.textContent).toBe('2');
    expect(row.textContent).toContain('site1.example');
    row.click();
    expect(opened).toEqual(['file:doc-1:page:2', 'web:s1']);

    // Web pages open from the panel (with its safe-link check), never straight from here.
    expect(el.querySelector('a[target="_blank"], a[href^="https:"]')).toBeNull();
    expect(el.querySelector('a[href^="/documents/"]')).toBeNull();

    const gone = el.querySelector('.is-gone') as HTMLElement;
    expect(gone.tagName).toBe('SPAN');
    expect(gone.textContent).toContain('Source no longer available');
    expect(gone.querySelector('.cite')?.textContent).toBe('3');
    expect(el.querySelector('a[href="/tasks/t-1"]')?.textContent).toContain('Open research');
    expect(el.querySelector('a[href="/artifacts/a-1"]')?.textContent).toContain('Open report');
    expect(el.textContent).not.toContain('t-1');
  });

  it('shows 5 web sources, then Show more, keeping the numbers', () => {
    const { fixture, el } = render({ id: 'm', role: 'assistant', text: '', webCitations: Array.from({ length: 12 }, (_, i) => web(i)) });
    expect(webRows(el)).toHaveLength(5);
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Show 7 more sources')) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(webRows(el)).toHaveLength(12);
    expect(webRows(el).map((row) => row.querySelector('.cite')?.textContent)).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1)));
  });
});

describe('ChatSourcesComponent open source and repeats', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the source the panel is open at as on', () => {
    const { fixture, el } = render({ id: 'm', role: 'assistant', text: '', citations: [{ documentId: 'doc-1', displayLabel: 'Our contract.pdf', locator: 'page:2' }], webCitations: [web(1)] });
    const chip = el.querySelector('button.chip') as HTMLButtonElement;
    const [row] = webRows(el);
    expect(chip.classList.contains('is-on') || row.classList.contains('is-on')).toBe(false);
    expect(row.hasAttribute('aria-expanded')).toBe(false);
    fixture.componentRef.setInput('activeKey', 'web:s1');
    fixture.detectChanges();
    expect(row.classList.contains('is-on')).toBe(true);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(chip.classList.contains('is-on')).toBe(false);
    fixture.componentRef.setInput('activeKey', 'file:doc-1:page:2');
    fixture.detectChanges();
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(row.classList.contains('is-on')).toBe(false);
  });

  it('lists a repeated web source once, numbered like the markers', () => {
    const { el } = render({ id: 'm', role: 'assistant', text: '', webCitations: [web(1), { ...web(1), sourceId: 'S1', label: 'Copy' }, web(2)] });
    expect(webRows(el).map((row) => [row.querySelector('.cite')?.textContent, row.querySelector('.web-title')?.textContent])).toEqual([['1', 'Source 1'], ['2', 'Source 2']]);
  });
});

describe('ChatSourcesComponent link names and focus', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('gives several research results distinct names, and a single one its plain name', () => {
    const { el } = render({ id: 'm', role: 'assistant', text: '', taskRefs: [{ taskId: 't-1' }], artifactRefs: [{ artifactId: 'a-1' }, { artifactId: 'a-2' }, { artifactId: 'a-3' }] });
    expect(el.querySelector('a[href="/tasks/t-1"]')?.getAttribute('aria-label')).toBeNull();
    const reports = Array.from(el.querySelectorAll('a[href^="/artifacts/"]')).map((a) => a.getAttribute('aria-label'));
    expect(reports).toEqual(['Open report 1 of 3', 'Open report 2 of 3', 'Open report 3 of 3']);
    expect(el.querySelector('a[href="/artifacts/a-2"]')?.textContent).toContain('Open report');
  });

  it('shows where in a web page the answer came from', () => {
    const { el } = render({ id: 'm', role: 'assistant', text: '', webCitations: [{ ...web(1), locator: 'Section 4' }, web(2)] });
    const rows = webRows(el);
    expect(rows[0].textContent).toContain('Section 4');
    expect(rows[0].getAttribute('aria-label')).toBe('Source 1: Source 1, Section 4. Show the passage');
    expect(rows[1].getAttribute('aria-label')).toBe('Source 2: Source 2. Show the passage');
    expect(rows.every((row) => row.getAttribute('aria-haspopup') === 'dialog')).toBe(true);
  });

  it('moves focus to the destination heading after opening a result', async () => {
    const heading = document.createElement('h1');
    heading.id = 'detail-heading';
    document.body.appendChild(heading);
    try {
      const { el } = render({ id: 'm', role: 'assistant', text: '', taskRefs: [{ taskId: 't-1' }] });
      // Ctrl-click keeps RouterLink from navigating (no routes in this test) while the click handler still runs.
      el.querySelector('a[href="/tasks/t-1"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      expect(document.activeElement).toBe(heading);
      expect(heading.tabIndex).toBe(-1);
    } finally {
      heading.remove();
    }
  });
});
