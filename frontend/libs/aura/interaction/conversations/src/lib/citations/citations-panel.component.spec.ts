import { Component, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { ApiError } from '@aura/aura-http';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CitationSource } from './citation-models';
import { CitationPassageApi } from './citation-passage.service';
import { CitationsPanelComponent } from './citations-panel.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

const fileSource: CitationSource = { key: 'file:doc-1:section:3', number: 1, title: 'Garden plan.pdf', ref: { kind: 'file', documentId: 'doc-1', locator: 'section:3' } };
const webSource: CitationSource = {
  key: 'web:src-1', number: 2, title: 'Ferry times', claim: 'The crossing takes forty minutes.', retrievedAt: '2026-11-23T10:00:00Z',
  ref: { kind: 'web', sourceId: 'src-1', url: 'https://www.example.org/ferry/times?day=monday', researchId: 'res-1', taskId: null },
};
const removedLink: CitationSource = { key: 'web:src-2', number: 3, title: 'Old forum post', ref: { kind: 'web', sourceId: 'src-2', url: null, researchId: 'res-1', taskId: null } };
const memorySource: CitationSource = { key: 'memory:a1', number: null, title: 'Something Aura remembers', ref: { kind: 'memory', memoryId: 'mem-1', candidateId: null }, inlinePassage: 'Prefers the morning ferry.' };

@Component({
  standalone: true,
  imports: [CitationsPanelComponent],
  template: `
    <button type="button" id="opener">Sources</button>
    <div tabindex="-1" (keydown.escape)="outerEscapes = outerEscapes + 1">
      <aura-citations-panel [open]="open()" [sources]="sources()" [activeKey]="active()" heading="Sources"
        (activeKeyChange)="activeChanges.push($event); active.set($event)" (closed)="closes = closes + 1; open.set(false)"
        (retryInline)="inlineRetries.push($event.key)" />
    </div>
  `,
})
class HostComponent {
  readonly open = signal(false);
  readonly sources = signal<ReadonlyArray<CitationSource>>([fileSource, webSource, removedLink, memorySource]);
  readonly active = signal<string | null>(null);
  readonly activeChanges: string[] = [];
  readonly inlineRetries: string[] = [];
  closes = 0;
  outerEscapes = 0;
}

function fakeApi() {
  return {
    documentPassage: vi.fn().mockResolvedValue({ documentId: 'doc-1', filename: 'Garden plan.pdf', locator: 'section:3', before: 'The plan starts early. ', text: 'Plant tomatoes in March.', after: ' Water them daily.' }),
    researchEvidence: vi.fn().mockResolvedValue({
      sourceId: 'src-1', label: 'Ferry times', url: 'https://example.org/ferry/times', publisher: null, retrievedAt: '2026-11-23T10:00:00Z', locator: null,
      excerpts: ['Ferries leave hourly. The crossing takes forty minutes. Bikes travel free.', 'Tickets cost five pounds.'], truncated: false,
    }),
    task: vi.fn(),
  };
}

async function settle(fixture: ComponentFixture<HostComponent>): Promise<void> {
  fixture.detectChanges();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function render(api = fakeApi(), activeKey: string | null = null) {
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideRouter([]), { provide: CitationPassageApi, useValue: api }] });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  (fixture.nativeElement.querySelector('#opener') as HTMLButtonElement).focus();
  fixture.componentInstance.active.set(activeKey);
  fixture.componentInstance.open.set(true);
  await settle(fixture);
  return { fixture, api, el: fixture.nativeElement as HTMLElement };
}

const toggles = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>('button.cp-toggle'));
const buttonNamed = (el: HTMLElement, text: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text);

describe('CitationsPanelComponent', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    TestBed.resetTestingModule();
  });

  it('renders a labelled dialog with numbered sources and a separate memory group', async () => {
    const { el } = await render();
    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const heading = el.querySelector(`#${dialog.getAttribute('aria-labelledby')}`);
    expect(heading?.textContent).toBe('Sources');
    expect(el.querySelector('.cp-count')?.textContent).toBe('3 sources and 1 memory for this answer');
    expect(el.querySelector('button[aria-label="Close sources"]')).not.toBeNull();

    const numbered = Array.from(el.querySelectorAll('ol.cp-list > li'));
    expect(numbered.map((li) => li.querySelector('.cite')?.textContent)).toEqual(['1', '2', '3']);
    expect(numbered[0].textContent).toContain('File in your Library · section 3');
    expect(numbered[1].textContent).toContain('Web page · example.org · read Monday 23 Nov');
    const memories = el.querySelector('section.cp-group');
    expect(memories?.querySelector('h3')?.textContent).toBe('Also used: what Aura remembers');
    expect(memories?.querySelectorAll('li')).toHaveLength(1);
    expect(memories?.querySelector('.cite')).toBeNull();
    expect(memories?.querySelector('.cp-tile')).not.toBeNull();
    expect(memories?.textContent).toContain('Saved memory');
    expect(el.querySelector('.cp-item.is-active')?.getAttribute('data-citation-key')).toBe('file:doc-1:section:3');
    expect(toggles(el).map((b) => b.getAttribute('aria-controls') !== null)).toEqual([true, false, false, false]);
  });

  it('moves focus to the active source header on open, keeps it inside, and returns it to the opener on close', async () => {
    const { fixture, el } = await render(fakeApi(), 'web:src-1');
    expect(document.activeElement).toBe(toggles(el)[1]);
    // Clicking passage text lands focus on the dialog itself, so Escape still works.
    expect((el.querySelector('[role="dialog"]') as HTMLElement).tabIndex).toBe(-1);
    (el.querySelector('button[aria-label="Close sources"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await Promise.resolve();
    expect(document.activeElement?.id).toBe('opener');
  });

  it('fetches the passage again each time the panel opens', async () => {
    const { fixture, api } = await render();
    expect(api.documentPassage).toHaveBeenCalledTimes(1);
    fixture.componentInstance.open.set(false);
    await settle(fixture);
    fixture.componentInstance.open.set(true);
    await settle(fixture);
    expect(api.documentPassage).toHaveBeenCalledTimes(2);
  });

  it('scrolls once per change of active source, not when the list is rebuilt or the parent echoes the key', async () => {
    const scroll = vi.fn();
    const proto = HTMLElement.prototype as unknown as { scrollIntoView?: unknown };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = scroll;
    try {
      const { fixture, el } = await render();
      expect(scroll).toHaveBeenCalledTimes(1);
      toggles(el)[1].click();
      await settle(fixture);
      expect(fixture.componentInstance.active()).toBe('web:src-1');
      expect(scroll).toHaveBeenCalledTimes(2);
      fixture.componentInstance.sources.set([...fixture.componentInstance.sources()]);
      await settle(fixture);
      expect(scroll).toHaveBeenCalledTimes(2);
      fixture.componentInstance.active.set('web:src-2');
      await settle(fixture);
      expect(scroll).toHaveBeenCalledTimes(3);
    } finally {
      if (original === undefined) delete proto.scrollIntoView;
      else proto.scrollIntoView = original;
    }
  });

  it('says when a memory is still being saved, and asks the caller to reload a memory that failed', async () => {
    const { fixture, el } = await render(fakeApi(), 'memory:a1');
    fixture.componentInstance.sources.set([{ ...memorySource, inlinePassage: null, inlineState: 'pending' }]);
    await settle(fixture);
    expect(el.querySelector('.cp-detail')?.textContent).toContain('Aura is still saving this memory.');
    expect(buttonNamed(el, 'Try again')).toBeUndefined();

    fixture.componentInstance.sources.set([{ ...memorySource, inlinePassage: null, inlineState: 'error' }]);
    await settle(fixture);
    (buttonNamed(el, 'Try again') as HTMLButtonElement).click();
    expect(fixture.componentInstance.inlineRetries).toEqual(['memory:a1']);
  });

  it('expands the first source by default and highlights its passage in context', async () => {
    const { el, api } = await render();
    expect(toggles(el).map((b) => b.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'false', 'false']);
    expect(document.activeElement).toBe(toggles(el)[0]);
    expect(api.documentPassage).toHaveBeenCalledWith('doc-1', 'section:3');
    const quote = el.querySelector('.cp-detail blockquote') as HTMLElement;
    expect(el.querySelector('.cp-label')?.textContent).toBe('The part Aura used');
    expect(quote.querySelector('mark')?.textContent).toBe('Plant tomatoes in March.');
    expect(quote.querySelectorAll('.cp-context')[0].textContent).toContain('The plan starts early.');
    expect(quote.querySelectorAll('.cp-context')[1].textContent).toContain('Water them daily.');
    const open = el.querySelector('a[href="/documents/doc-1"]') as HTMLAnchorElement;
    expect(open.textContent).toContain('Open in Library');
  });

  it('closes the panel when Open in Library is followed', async () => {
    const { fixture, el } = await render();
    // Ctrl-click keeps RouterLink from navigating (no routes here) while the click handler still runs.
    el.querySelector('a[href="/documents/doc-1"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('switches the active source, emits activeKeyChange and loads the web passage', async () => {
    const { fixture, el, api } = await render();
    toggles(el)[1].click();
    await settle(fixture);
    expect(fixture.componentInstance.activeChanges).toEqual(['web:src-1']);
    expect(toggles(el).map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false', 'false']);
    expect(api.researchEvidence).toHaveBeenCalledWith('res-1', 'src-1');
    expect(el.querySelector('.cp-detail mark')?.textContent).toBe('The crossing takes forty minutes.');
    const more = el.querySelector('details.cp-more') as HTMLDetailsElement;
    expect(more.querySelector('summary')?.textContent).toBe('More from this page (1)');
    expect(more.textContent).toContain('Tickets cost five pounds.');
  });

  it('opens the memory group item with its inline passage and memory link', async () => {
    const { el } = await render(fakeApi(), 'memory:a1');
    const detail = el.querySelector('.cp-detail') as HTMLElement;
    expect(detail.querySelector('mark')?.textContent).toBe('Prefers the morning ferry.');
    expect((detail.querySelector('a[href="/memory/mem-1"]') as HTMLAnchorElement).textContent).toContain('Open memory');
  });

  it('emits closed on Escape without letting the key reach an outer drawer, and on the close button', async () => {
    const { fixture, el } = await render();
    (el.querySelector('[role="dialog"]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(1);
    expect(fixture.componentInstance.outerEscapes).toBe(0);
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    await Promise.resolve();
    expect(document.activeElement?.id).toBe('opener');

    fixture.componentInstance.open.set(true);
    await settle(fixture);
    (el.querySelector('button[aria-label="Close sources"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.closes).toBe(2);
  });

  it('warns before opening a web page, shows the full URL, and Cancel returns focus', async () => {
    const { fixture, el } = await render(fakeApi(), 'web:src-1');
    expect(el.querySelector('a[target="_blank"]')).toBeNull();
    const openButton = buttonNamed(el, 'Open web page') as HTMLButtonElement;
    expect(openButton.getAttribute('aria-expanded')).toBe('false');
    openButton.click();
    await settle(fixture);

    const warning = el.querySelector('[role="group"]') as HTMLElement;
    expect(el.querySelector(`#${warning.getAttribute('aria-labelledby')}`)?.textContent).toContain("You're leaving Aura");
    expect(warning.querySelector('strong')?.textContent).toBe('example.org');
    expect(warning.querySelector('.cp-url')?.textContent).toBe('https://www.example.org/ferry/times?day=monday');
    expect(warning.textContent).toContain("Web pages aren't checked by Aura. Only continue if you trust this site.");
    const link = warning.querySelector('a[target="_blank"]') as HTMLAnchorElement;
    expect(link.href).toBe('https://www.example.org/ferry/times?day=monday');
    expect(link.rel).toBe('noopener noreferrer');
    expect(link.textContent).toContain('(opens in a new tab)');
    expect(openButton.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(warning);

    (buttonNamed(warning, 'Cancel') as HTMLButtonElement).click();
    await settle(fixture);
    expect(el.querySelector('[role="group"]')).toBeNull();
    expect(document.activeElement).toBe(buttonNamed(el, 'Open web page'));

    // Following "Open page" closes the warning after the click (jsdom can't open the tab, so stop it).
    (buttonNamed(el, 'Open web page') as HTMLButtonElement).click();
    await settle(fixture);
    const pageLink = el.querySelector('[role="group"] a[target="_blank"]') as HTMLAnchorElement;
    pageLink.addEventListener('click', (event) => event.preventDefault());
    pageLink.click();
    expect(el.querySelector('[role="group"]')).not.toBeNull();
    await settle(fixture);
    expect(el.querySelector('[role="group"]')).toBeNull();
    expect(document.activeElement).toBe(buttonNamed(el, 'Open web page'));
  });

  it('says when a web link was removed for safety', async () => {
    const { el } = await render(fakeApi(), 'web:src-2');
    expect(el.querySelector('.cp-detail')?.textContent).toContain("Link removed for safety. Aura kept what it read, but the page can't be opened from here.");
    expect(buttonNamed(el, 'Open web page')).toBeUndefined();
  });

  it('shows the error state with Try again, which loads the passage again', async () => {
    const api = fakeApi();
    api.documentPassage.mockReset();
    api.documentPassage.mockRejectedValueOnce(new ApiError(500, 'Passage unavailable (500).'));
    api.documentPassage.mockResolvedValueOnce({ documentId: 'doc-1', filename: 'Garden plan.pdf', locator: 'section:3', before: '', text: 'Plant tomatoes in March.', after: '' });
    const { fixture, el } = await render(api);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Couldn't load this passage. The answer itself isn't affected.");
    (buttonNamed(el, 'Try again') as HTMLButtonElement).click();
    await settle(fixture);
    expect(api.documentPassage).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.querySelector('.cp-detail mark')?.textContent).toBe('Plant tomatoes in March.');
  });

  it('shows deleted sources and loading skeletons in plain words', async () => {
    const api = fakeApi();
    api.documentPassage.mockReturnValue(new Promise(() => undefined));
    const { fixture, el } = await render(api);
    const busy = el.querySelector('.cp-detail [aria-busy="true"]') as HTMLElement;
    expect(busy.querySelector('aura-skeleton')).not.toBeNull();
    expect(busy.textContent).toContain('Loading the passage');

    fixture.componentInstance.sources.set([{ key: 'gone:1', number: 1, title: 'Research source deleted', ref: { kind: 'gone' } }]);
    await settle(fixture);
    expect(el.querySelector('.cp-detail')?.textContent).toContain("This source was deleted, so its passage can't be shown.");
    expect(el.querySelector('.cp-count')?.textContent).toBe('1 source for this answer');
  });

  it('renders passage text as text, never as markup', async () => {
    const api = fakeApi();
    api.documentPassage.mockResolvedValue({ documentId: 'doc-1', filename: 'x', locator: 'section:3', before: '<b>bold</b> ', text: '<img src=x onerror=alert(1)>', after: '' });
    const { el } = await render(api);
    expect(el.querySelector('.cp-detail img')).toBeNull();
    expect(el.querySelector('.cp-detail b')).toBeNull();
    expect(el.querySelector('.cp-detail mark')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});
