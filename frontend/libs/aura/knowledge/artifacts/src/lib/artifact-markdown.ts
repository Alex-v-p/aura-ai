import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { safeArtifactLink } from './artifact-links';

/**
 * Safe Markdown for Made by Aura previews: marked (GFM) then DOMPurify with the same allowlist as
 * the chat renderer (libs/aura/interaction/conversations/src/lib/safe-markdown.ts). No images,
 * media, forms, styles or scripts. A link stays live only for a public https URL
 * (safeArtifactLink) and opens in a new tab; any other link renders as its plain text.
 * Kept local because a knowledge library must not depend on the conversation feature.
 */
const ALLOWED_TAGS = [
  'a', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'li', 'ol', 'p', 'pre', 's', 'strong', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'tr', 'ul', 'span',
];
const ALLOWED_ATTR = ['align', 'colspan', 'href', 'rel', 'rowspan', 'target', 'title'];
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto):)/i;
const FORBID_TAGS = ['audio', 'base', 'button', 'canvas', 'embed', 'form', 'iframe', 'img', 'input', 'link', 'math', 'meta', 'object', 'picture', 'script', 'select', 'source', 'style', 'svg', 'template', 'textarea', 'video'];

/** Render Markdown to sanitized HTML for `[innerHTML]`. Malformed input renders as nothing. */
export function renderArtifactMarkdown(source: string): string {
  let raw = '';
  try {
    raw = marked.parse(source, { gfm: true, async: false, silent: true }) as string;
  } catch {
    raw = '';
  }
  const clean = DOMPurify.sanitize(raw, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP,
    FORBID_TAGS,
    FORBID_ATTR: ['style', 'id', 'class'],
  });
  return normalizeLinks(clean);
}

function normalizeLinks(html: string): string {
  if (typeof DOMParser === 'undefined') return html;
  const document = new DOMParser().parseFromString(html, 'text/html');
  for (const anchor of Array.from(document.body.querySelectorAll('a'))) {
    const href = safeArtifactLink(anchor.getAttribute('href'));
    if (!href) {
      // Not a public https link: keep the words, drop the link.
      anchor.replaceWith(...Array.from(anchor.childNodes));
      continue;
    }
    anchor.setAttribute('href', href);
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer');
  }
  return document.body.innerHTML;
}
