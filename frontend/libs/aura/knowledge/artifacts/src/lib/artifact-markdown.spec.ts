import { describe, expect, it } from 'vitest';
import { renderArtifactMarkdown } from './artifact-markdown';

function render(source: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderArtifactMarkdown(source);
  return host;
}

describe('renderArtifactMarkdown', () => {
  it('renders headings, paragraphs, lists and emphasis', () => {
    const host = render('# Heat pumps\n\n## Short answer\n\nA **hybrid** is *lower risk*.\n\n- Hybrid\n- Full electric\n\n1. Insulate\n2. Switch');
    expect(host.querySelector('h1')?.textContent).toBe('Heat pumps');
    expect(host.querySelector('h2')?.textContent).toBe('Short answer');
    expect(host.querySelector('strong')?.textContent).toBe('hybrid');
    expect(host.querySelector('em')?.textContent).toBe('lower risk');
    expect(Array.from(host.querySelectorAll('ul li'), (item) => item.textContent)).toEqual(['Hybrid', 'Full electric']);
    expect(Array.from(host.querySelectorAll('ol li'), (item) => item.textContent)).toEqual(['Insulate', 'Switch']);
  });

  it('renders GFM tables and code', () => {
    const host = render('| Option | Cost |\n| --- | --- |\n| Hybrid | €6,500 |\n\n`inline`\n\n```\nblock\n```');
    expect(host.querySelector('table th')?.textContent).toBe('Option');
    expect(host.querySelector('table td')?.textContent).toBe('Hybrid');
    expect(host.querySelector('pre code')?.textContent).toContain('block');
  });

  it('removes scripts', () => {
    const html = renderArtifactMarkdown('Hello\n\n<script>alert(1)</script>');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('alert(1)');
    expect(render('Hello\n\n<script>alert(1)</script>').querySelector('script')).toBeNull();
  });

  it('removes images, both Markdown and HTML, and their handlers', () => {
    const html = renderArtifactMarkdown('![chart](https://example.com/chart.png)\n\n<img src="x" onerror="alert(1)">');
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('alert(1)');
  });

  it('removes inline handlers, styles, ids and classes', () => {
    const host = render('<p style="color:red" onclick="steal()" id="x" class="y">Hi</p>');
    const paragraph = host.querySelector('p');
    expect(paragraph?.textContent).toBe('Hi');
    expect(paragraph?.getAttribute('style')).toBeNull();
    expect(paragraph?.getAttribute('onclick')).toBeNull();
    expect(paragraph?.getAttribute('id')).toBeNull();
    expect(paragraph?.getAttribute('class')).toBeNull();
    expect(host.innerHTML).not.toContain('steal()');
  });

  it('removes forbidden elements such as style, iframe, form and svg', () => {
    const html = renderArtifactMarkdown('<style>body{display:none}</style><iframe src="https://example.com"></iframe><form><input></form><svg><circle/></svg>Text');
    expect(html).not.toMatch(/<(style|iframe|form|input|svg)/i);
  });

  it('drops javascript: and data: link targets', () => {
    for (const source of ['[click](javascript:alert(1))', '<a href="javascript:alert(1)">click</a>', '<a href="data:text/html,hi">click</a>']) {
      const host = render(source);
      const attributes = Array.from(host.querySelectorAll('*')).flatMap((element) => Array.from(element.attributes, (attribute) => attribute.value));
      expect(attributes.some((value) => /javascript:|data:/i.test(value))).toBe(false);
      for (const anchor of Array.from(host.querySelectorAll('a'))) expect(anchor.getAttribute('href')).toBeNull();
    }
  });

  it('opens external links in a new tab without opener or referrer', () => {
    const anchor = render('[Energy guide](https://example.com/guide)').querySelector('a');
    expect(anchor?.getAttribute('href')).toBe('https://example.com/guide');
    expect(anchor?.getAttribute('target')).toBe('_blank');
    expect(anchor?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('overrides a target or rel the source set on an external link', () => {
    const anchor = render('<a href="http://example.com" target="_self" rel="opener">x</a>').querySelector('a');
    expect(anchor?.getAttribute('target')).toBe('_blank');
    expect(anchor?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('keeps mailto links in the same tab', () => {
    const anchor = render('[Mail](mailto:help@example.com)').querySelector('a');
    expect(anchor?.getAttribute('href')).toBe('mailto:help@example.com');
    expect(anchor?.getAttribute('target')).toBeNull();
  });

  it('renders an empty string for empty input', () => {
    expect(renderArtifactMarkdown('')).toBe('');
  });
});
