import DOMPurify from 'dompurify';
import { marked, type Tokens } from 'marked';

const ALLOWED_TAGS = [
  'a', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'li', 'ol', 'p', 'pre', 's', 'strong', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'tr', 'ul', 'span',
];
const ALLOWED_ATTR = ['align', 'class', 'colspan', 'href', 'id', 'rel', 'rowspan', 'target', 'title'];
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto):)/i;

export function renderSafeAssistantMarkdown(source: string): string {
  return renderAssistantMarkdown(source, false, false).html;
}

const CITATION_MARKER_SOURCE = String.raw`\[source:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\]`;

/** A fresh global matcher for inline citation markers ("[source:<uuid>]"); group 1 is the source id. */
export function citationMarkerPattern(): RegExp {
  return new RegExp(CITATION_MARKER_SOURCE, 'gu');
}

/** Remove inline citation markers (and the spaces before them) from plain text, for example before copying. */
export function stripCitationMarkers(text: string): string {
  return text.replace(new RegExp(`[ \t]*${CITATION_MARKER_SOURCE}`, 'gu'), '');
}

/** One piece of text split on protected citation markers: plain text, or a marker's (lowercased) source id. */
export type CitationTextPart = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'cite'; readonly sourceId: string };

/** Turn protected markers back into their literal "[source:<uuid>]" text (used inside code). */
export function restoreCitationMarkers(text: string, token: string | null): string {
  if (!token || !text.includes(token)) return text;
  return text.replace(protectedMarkerPattern(token), (_match, id: string) => `[source:${id}]`);
}

/** Split text that went through Markdown rendering with protected citation markers. */
export function splitCitationMarkers(text: string, token: string | null): ReadonlyArray<CitationTextPart> {
  if (!token || !text.includes(token)) return text ? [{ kind: 'text', text }] : [];
  const parts: CitationTextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(protectedMarkerPattern(token))) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ kind: 'text', text: text.slice(last, index) });
    parts.push({ kind: 'cite', sourceId: match[1].toLowerCase() });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

function protectedMarkerPattern(token: string): RegExp {
  return new RegExp(`${token}([0-9a-fA-F-]{36})${token}`, 'gu');
}

export interface SafeMarkdownRenderResult {
  readonly html: string;
  readonly codeBlocks: ReadonlyArray<{ readonly code: string; readonly language: string; readonly index: number }>;
  readonly codeBlockMarker: string;
  /**
   * With `citations: true`, every "[source:<uuid>]" marker reaches the HTML as
   * `<token><uuid><token>` plain text, so Markdown can never read it as a link
   * reference. Null when markers were left as they are.
   */
  readonly citationToken: string | null;
}

/** Render with inert placeholders so Angular can own every fenced-code UI node. */
export function renderAssistantMarkdownWithCodePlaceholders(source: string, options: { readonly citations?: boolean } = {}): SafeMarkdownRenderResult {
  return renderAssistantMarkdown(source, true, options.citations ?? false);
}

function randomId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

function renderAssistantMarkdown(source: string, useCodePlaceholders: boolean, protectCitations: boolean): SafeMarkdownRenderResult {
  const codeBlocks: Array<{ readonly code: string; readonly language: string; readonly index: number }> = [];
  const codeBlockMarker = `aura-code-${randomId()}`;
  // Letters and digits only: Markdown treats it as ordinary text everywhere.
  const citationToken = protectCitations ? `auracite${randomId().replace(/[^a-z0-9]/giu, '').toLowerCase()}` : null;
  const markdown = citationToken ? source.replace(citationMarkerPattern(), (_match, id: string) => `${citationToken}${id}${citationToken}`) : source;
  const renderer = new marked.Renderer();
  renderer.code = ({ text, lang }: Tokens.Code): string => {
    const language = normalizeCodeLanguage(lang);
    const code = restoreCitationMarkers(text, citationToken);
    const index = codeBlocks.push({ code, language, index: codeBlocks.length }) - 1;
    return useCodePlaceholders
      ? `<span id="${codeBlockMarker}:${index}"></span>`
      : `<pre><code class="language-${language}">${escapeHtml(code)}</code></pre>`;
  };

  let rawHtml = '';
  try {
    rawHtml = marked.parse(markdown, { renderer, gfm: true, async: false, silent: true }) as string;
  } catch {
    // Malformed partial Markdown is represented as no rich content. The
    // transcript remains available and the next streaming fragment can render.
  }
  const sanitized = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP,
    FORBID_TAGS: ['audio', 'base', 'button', 'canvas', 'embed', 'form', 'iframe', 'img', 'input', 'link', 'math', 'meta', 'object', 'script', 'select', 'style', 'svg', 'template', 'textarea', 'video'],
    FORBID_ATTR: ['style'],
  });
  return { html: normalizeLinks(sanitized), codeBlocks, codeBlockMarker, citationToken };
}

export function normalizeCodeLanguage(language: string | undefined): string {
  const candidate = (language ?? '').trim().split(/\s+/u, 1)[0].toLowerCase();
  if (!candidate || !/^[a-z0-9+#._-]+$/u.test(candidate)) return 'text';
  return candidate.replaceAll('+', 'p').slice(0, 32) || 'text';
}

/** Copy without placing model output in any status or accessible label. */
export async function copyTextSafely(
  text: string,
  clipboard: Pick<Clipboard, 'writeText'> | undefined = typeof navigator === 'undefined' ? undefined : navigator.clipboard,
  documentRef: Document | undefined = typeof document === 'undefined' ? undefined : document,
): Promise<boolean> {
  try {
    if (clipboard) {
      await clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based browser fallback.
  }
  if (!documentRef) return false;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = documentRef.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    documentRef.body.appendChild(textarea);
    textarea.select();
    const copied = documentRef.execCommand('copy');
    return copied;
  } catch {
    return false;
  } finally {
    textarea?.remove();
  }
}

function normalizeLinks(html: string): string {
  if (typeof DOMParser === 'undefined') return html;
  const document = new DOMParser().parseFromString(html, 'text/html');
  for (const anchor of Array.from(document.body.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href') ?? '';
    if (!ALLOWED_URI_REGEXP.test(href)) {
      anchor.removeAttribute('href');
      anchor.removeAttribute('target');
      anchor.removeAttribute('rel');
    } else if (/^https?:/i.test(href)) {
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
  }
  return document.body.innerHTML;
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
