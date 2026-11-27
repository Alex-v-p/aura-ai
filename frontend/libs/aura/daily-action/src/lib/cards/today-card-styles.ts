/**
 * Layout shared by the Today cards: section heading row, bordered list, list rows, row icon,
 * 24px tick box (44px on touch). Tokens only.
 */
export const TODAY_CARD_STYLES = `
  :host { display: block; min-width: 0; }
  .sec { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
  .sec-h { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); justify-content: space-between; min-width: 0; }
  .sec-h h2 { font: var(--text-section); margin: 0; }
  .side .sec-h h2 { font: var(--text-card-title); }
  .sec-link { align-items: center; color: var(--accent-text); display: inline-flex; font: var(--text-meta); font-weight: 600; min-height: 24px; text-decoration: underline; text-underline-offset: 2px; }
  .sec-link:hover { color: var(--accent-hover); }
  .sec-link:focus-visible, .t-link:focus-visible { border-radius: 4px; outline: 2px solid var(--focus); outline-offset: 2px; }
  .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; min-width: 0; overflow: hidden; padding: 0; }
  .li { align-items: center; border-top: 1px solid var(--border); box-sizing: border-box; display: flex; gap: var(--space-3); min-height: 56px; min-width: 0; padding: var(--space-3) var(--space-4); }
  .li:first-child { border-top: 0; }
  .li.top { align-items: flex-start; }
  .li.group { background: var(--surface-subtle); min-height: 0; padding: var(--space-2) var(--space-4); }
  .group-label { color: var(--text-muted); font: var(--text-nav-section); letter-spacing: .04em; margin: 0; text-transform: uppercase; }
  .grow { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
  .t { color: var(--text); font: var(--text-label); font-size: .9375rem; margin: 0; overflow-wrap: anywhere; }
  .t-link { color: var(--text); display: block; font: var(--text-label); font-size: .9375rem; max-width: 100%; text-decoration: none; }
  .t-link:hover { text-decoration: underline; }
  .s { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
  .s a { color: var(--accent-text); }
  .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
  .inline-link { align-items: center; color: var(--accent-text); display: inline-flex; font: var(--text-meta); font-weight: 600; min-height: 24px; }
  .inline-link:focus-visible { border-radius: 4px; outline: 2px solid var(--focus); outline-offset: 2px; }
  .ico { align-items: center; border-radius: var(--r-sm); display: inline-flex; flex: 0 0 32px; height: 32px; justify-content: center; width: 32px; }
  .ico.warn { background: var(--warning-surface); color: var(--warning-text); }
  .ico.info { background: var(--info-surface); color: var(--info-text); }
  .ico.accent { background: var(--accent-subtle); color: var(--accent-text); }
  .ico.danger { background: var(--danger-surface); color: var(--danger-text); }
  .err { color: var(--danger-text); font: var(--text-meta); margin: 0; }
  .cb { align-items: center; cursor: pointer; display: inline-flex; flex: 0 0 24px; height: 24px; justify-content: center; width: 24px; }
  .cb input { accent-color: var(--accent); cursor: pointer; height: 20px; margin: 0; width: 20px; }
  .cb input:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .cb input:disabled { cursor: not-allowed; }
  .done .t-link { color: var(--text-muted); text-decoration: line-through; }
  .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
  @media (pointer: coarse) {
    .cb { flex-basis: 44px; height: 44px; margin: -10px; width: 44px; }
    .sec-link, .inline-link { min-height: 44px; }
  }
  @media (max-width: 760px) { .li { padding: var(--space-3); } }
`;
