import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  copyTextSafely, normalizeCodeLanguage, renderAssistantMarkdownWithCodePlaceholders, renderSafeAssistantMarkdown,
  restoreCitationMarkers, splitCitationMarkers, stripCitationMarkers,
} from './safe-markdown';
import { SafeMarkdownComponent } from './safe-markdown.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

function documentFor(markdown: string): Document {
  return new DOMParser().parseFromString(renderSafeAssistantMarkdown(markdown), 'text/html');
}

describe('safe assistant Markdown', () => {
  it('renders the supported Markdown vocabulary', () => {
    const document = documentFor([
      '# Heading',
      '',
      'A **bold** and *emphasized* paragraph with `inline code`.',
      '',
      '- one',
      '- two',
      '',
      '> a blockquote',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| A | B |',
      '',
      '---',
      '',
      '[Aura](https://example.test/docs) and [mail](mailto:help@example.test)',
      '',
      '```TypeScript\nconst answer = 42;\n```',
    ].join('\n'));

    expect(document.querySelector('h1')?.textContent).toBe('Heading');
    expect(document.querySelector('strong')?.textContent).toBe('bold');
    expect(document.querySelector('em')?.textContent).toBe('emphasized');
    expect(document.querySelectorAll('ul li')).toHaveLength(2);
    expect(document.querySelector('blockquote')?.textContent).toContain('a blockquote');
    expect(document.querySelectorAll('table th')).toHaveLength(2);
    expect(document.querySelector('hr')).not.toBeNull();
    expect(document.querySelector('code')?.textContent).toContain('inline code');
    expect(document.querySelector('pre code')?.textContent).toContain('const answer = 42;');
  });

  it('allows only safe link schemes and adds safe external-link attributes', () => {
    const document = documentFor([
      '[http](http://example.test)',
      '[https](https://example.test)',
      '[mail](mailto:help@example.test)',
      '[javascript](javascript:alert(1))',
      '[data](data:text/html,<script>alert(1)</script>)',
      '[file](file:///tmp/private.txt)',
    ].join('\n\n'));

    const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')];
    expect(links.map((link) => link.textContent)).toEqual(['http', 'https', 'mail']);
    expect(links[0]?.target).toBe('_blank');
    expect(links[0]?.rel).toContain('noopener');
    expect(links[0]?.rel).toContain('noreferrer');
    expect(links[2]?.target).not.toBe('_blank');
    expect(document.body.innerHTML).not.toMatch(/javascript:|data:|file:/i);
  });

  it('removes dangerous elements, attributes, and malformed HTML while keeping text inert', () => {
    const document = documentFor([
      '<script>alert(1)</script><style>body{display:none}</style>',
      '<form><button formaction="javascript:alert(2)">submit</button></form>',
      '<img src="https://example.test/x.png" onerror="alert(3)">',
      '<iframe src="https://example.test"></iframe><video src="x"></video>',
      '<div onclick="alert(4)"><span>safe text',
    ].join('\n'));

    expect(document.querySelector('script, style, form, button, img, iframe, video, audio, object, embed')).toBeNull();
    expect(document.querySelector('[onerror], [onclick], [onload], [style]')).toBeNull();
    expect(document.body.textContent).toContain('safe text');
    expect(document.body.innerHTML).not.toMatch(/javascript:|data:|file:/i);
  });

  it('normalizes fenced-code language labels to bounded plain text', () => {
    const document = documentFor('```TypeScript\nconst answer = 42;\n```');
    expect(document.querySelector('pre code')?.className).toBe('language-typescript');
    expect(normalizeCodeLanguage(' c++ ')).toBe('cpp');
    expect(normalizeCodeLanguage('')).toBe('text');
    expect(normalizeCodeLanguage('javascript"><script>')).toBe('text');
    expect(normalizeCodeLanguage('x'.repeat(200))).toMatch(/^x{32}$/u);
  });

  it('sanitizes every streaming fragment independently', () => {
    const fragments = [
      'Partial **answer** with <scr',
      'ipt>alert(1)</script> and [safe](https://example.test)',
      '\n\n```python\nprint("done")\n```',
    ];

    for (const fragment of fragments) {
      const document = documentFor(fragment);
      expect(document.querySelector('script, iframe, img, form, button')).toBeNull();
      expect(document.body.innerHTML).not.toMatch(/on[a-z]+\s*=|javascript:|data:|file:/i);
    }
  });

  it('handles a large response without emitting active content', () => {
    const document = documentFor(Array.from({ length: 2_000 }, (_, index) => `- item ${index} with **content**`).join('\n'));

    expect(document.querySelectorAll('li')).toHaveLength(2_000);
    expect(document.querySelector('script, style, iframe, form, button, img')).toBeNull();
  });

  it('retains fenced-code provenance when fences are nested and rejects raw pre as a code control', () => {
    const nested = renderAssistantMarkdownWithCodePlaceholders([
      '- list item\n\n  ```python\n  print("nested list")\n  ```',
      '> quote\n> ```json\n> {"nested":true}\n> ```',
      '<pre><code>raw HTML code</code></pre>',
    ].join('\n\n'));
    const document = new DOMParser().parseFromString(nested.html, 'text/html');
    expect(document.querySelectorAll('[id^="aura-code-"]')).toHaveLength(2);
    expect(nested.codeBlocks.map((block) => block.code)).toEqual(['print("nested list")', '{"nested":true}']);
    expect(document.querySelector('pre code')?.textContent).toContain('raw HTML code');
  });

  it('copies without exposing code in the result and falls back when Clipboard API is unavailable', async () => {
    const clipboard = { writeText: async (text: string) => { void text; } };
    expect(await copyTextSafely('private code', clipboard)).toBe(true);

    const fallbackDocument = document.implementation.createHTMLDocument();
    Object.defineProperty(fallbackDocument, 'execCommand', { value: () => true });
    expect(await copyTextSafely('private code', undefined, fallbackDocument)).toBe(true);

    const unavailableDocument = document.implementation.createHTMLDocument();
    Object.defineProperty(unavailableDocument, 'execCommand', { value: () => false });
    expect(await copyTextSafely('private code', undefined, unavailableDocument)).toBe(false);

    const throwingDocument = document.implementation.createHTMLDocument();
    Object.defineProperty(throwingDocument, 'execCommand', { value: () => { throw new Error('copy denied'); } });
    expect(await copyTextSafely('private code', undefined, throwingDocument)).toBe(false);
    expect(throwingDocument.body.querySelector('textarea')).toBeNull();
    expect(throwingDocument.body.textContent).not.toContain('private code');
  });
});

const SOURCE_A = '0a1b2c3d-0000-4000-8000-00000000000a';
const SOURCE_B = '0a1b2c3d-0000-4000-8000-00000000000b';

describe('citation markers in assistant Markdown', () => {
  it('keeps markers as plain text through Markdown and sanitizing, even where Markdown could read a link reference', () => {
    const rendered = renderAssistantMarkdownWithCodePlaceholders([
      `- Ferries leave hourly [source:${SOURCE_A}]`,
      '',
      `[source:${SOURCE_B}]: https://ferry.example/defined`,
      '',
      `Tickets [source:${SOURCE_B}] and \`[source:${SOURCE_A}]\` in code.`,
    ].join('\n'), { citations: true });
    const token = rendered.citationToken;
    expect(token).toMatch(/^auracite[a-z0-9]+$/u);
    const document = new DOMParser().parseFromString(rendered.html, 'text/html');
    // No marker became a link reference: the would-be definition stays visible text (only its bare URL is autolinked).
    expect(Array.from(document.querySelectorAll('a'), (anchor) => anchor.textContent)).toEqual(['https://ferry.example/defined']);
    const text = document.body.textContent ?? '';
    expect(splitCitationMarkers(text, token).filter((part) => part.kind === 'cite').map((part) => part.kind === 'cite' && part.sourceId))
      .toEqual([SOURCE_A, SOURCE_B, SOURCE_B, SOURCE_A]);
    expect(restoreCitationMarkers(document.querySelector('code')?.textContent ?? '', token)).toBe(`[source:${SOURCE_A}]`);
  });

  it('keeps markers in fenced code literal', () => {
    const rendered = renderAssistantMarkdownWithCodePlaceholders(`\`\`\`text\nsee [source:${SOURCE_A}]\n\`\`\``, { citations: true });
    expect(rendered.codeBlocks[0]?.code).toBe(`see [source:${SOURCE_A}]`);
  });

  it('leaves markers untouched unless asked, and strips them from copied text', () => {
    expect(renderAssistantMarkdownWithCodePlaceholders(`a [source:${SOURCE_A}]`).citationToken).toBeNull();
    expect(renderSafeAssistantMarkdown(`a [source:${SOURCE_A}]`)).toContain(`[source:${SOURCE_A}]`);
    expect(stripCitationMarkers(`- Ferries leave hourly [source:${SOURCE_A}] [source:${SOURCE_B}]\nDone.`)).toBe('- Ferries leave hourly\nDone.');
    expect(stripCitationMarkers('[source:not-a-uuid] stays')).toBe('[source:not-a-uuid] stays');
  });

  it('splits text into plain parts and lowercased source ids', () => {
    expect(splitCitationMarkers('plain', null)).toEqual([{ kind: 'text', text: 'plain' }]);
    const token = 'auracitetest';
    expect(splitCitationMarkers(`a ${token}${SOURCE_A.toUpperCase()}${token} b`, token)).toEqual([
      { kind: 'text', text: 'a ' }, { kind: 'cite', sourceId: SOURCE_A }, { kind: 'text', text: ' b' },
    ]);
  });
});

describe('SafeMarkdownComponent citation markers', () => {
  afterEach(() => TestBed.resetTestingModule());

  function render(content: string, citeNumbers: ReadonlyMap<string, number> | null) {
    TestBed.configureTestingModule({ imports: [SafeMarkdownComponent] });
    const fixture = TestBed.createComponent(SafeMarkdownComponent);
    fixture.componentRef.setInput('content', content);
    fixture.componentRef.setInput('citeNumbers', citeNumbers);
    const cited: string[] = [];
    fixture.componentInstance.cite.subscribe((id) => cited.push(id));
    fixture.detectChanges();
    return { fixture, cited, el: fixture.nativeElement as HTMLElement };
  }

  it('turns known markers into numbered buttons and leaves unknown ones out', () => {
    const unknown = '0a1b2c3d-0000-4000-8000-0000000000ff';
    const { el, cited } = render(`- Ferries leave hourly [source:${SOURCE_A}]\n- Unlisted claim [source:${unknown}]`, new Map([[SOURCE_A, 3]]));
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('button.cite-marker'));
    expect(buttons).toHaveLength(1);
    expect(buttons[0].type).toBe('button');
    expect(buttons[0].getAttribute('aria-haspopup')).toBe('dialog');
    expect(buttons[0].getAttribute('aria-label')).toBe('Source 3, show where this came from');
    expect(buttons[0].textContent?.trim()).toBe('3');
    expect(buttons[0].closest('li')?.textContent).toContain('Ferries leave hourly');
    expect(el.textContent).not.toContain('[source:');
    expect(el.textContent).not.toContain('auracite');
    buttons[0].click();
    expect(cited).toEqual([SOURCE_A]);
  });

  it('shows numbers once they arrive without the markers ever showing as text', () => {
    const { fixture, el } = render(`Tickets are cheaper online [source:${SOURCE_B}]`, null);
    expect(el.querySelector('button.cite-marker')).toBeNull();
    expect(el.textContent).not.toContain('[source:');
    fixture.componentRef.setInput('citeNumbers', new Map([[SOURCE_B, 1]]));
    fixture.detectChanges();
    expect(el.querySelector('button.cite-marker')?.textContent?.trim()).toBe('1');
  });

  it('shows the marker whose sources panel is open as on, and only that one', () => {
    const { fixture, el } = render(`Ferries [source:${SOURCE_A}] and tickets [source:${SOURCE_B}]`, new Map([[SOURCE_A, 1], [SOURCE_B, 2]]));
    const markers = (): HTMLButtonElement[] => Array.from(el.querySelectorAll<HTMLButtonElement>('button.cite-marker'));
    expect(markers().some((button) => button.classList.contains('is-on') || button.hasAttribute('aria-expanded'))).toBe(false);
    fixture.componentRef.setInput('activeCite', SOURCE_B.toUpperCase());
    fixture.detectChanges();
    expect(markers().map((button) => [button.classList.contains('is-on'), button.getAttribute('aria-expanded')])).toEqual([[false, null], [true, 'true']]);
  });

  it('keeps markers literal in code and never puts a button inside a link', () => {
    const { el } = render(`\`[source:${SOURCE_A}]\` and [the timetable [source:${SOURCE_A}]](https://ferry.example/timetable)\n\n\`\`\`\n[source:${SOURCE_B}]\n\`\`\``, new Map([[SOURCE_A, 1], [SOURCE_B, 2]]));
    expect(el.querySelector('p > code')?.textContent?.trim()).toBe(`[source:${SOURCE_A}]`);
    expect(el.querySelector('.code-block code')?.textContent).toBe(`[source:${SOURCE_B}]`);
    expect(el.querySelector('a button, button.cite-marker')).toBeNull();
    expect(el.querySelector('a')?.textContent?.trim()).toBe('the timetable');
  });
});
