/**
 * Shared component styles for the evaluation setup pages: the row list the boards draw
 * (title + version, one meta line, status and actions on the right), the Technical details
 * disclosure and the small notes under lists. Use as `styles: [EVAL_SETUP_STYLES, ...]`.
 */
export const EVAL_SETUP_STYLES = `
  :host { display: block; }
  .stack { display: grid; gap: var(--space-6); min-width: 0; }
  .section { display: grid; gap: var(--space-3); min-width: 0; }
  .section-title { font: var(--text-section); margin: 0; }
  .section-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
  .rows { list-style: none; margin: 0; padding: 0; }
  .row {
    align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap;
    gap: var(--space-3) var(--space-4); justify-content: space-between; padding: var(--space-4) var(--space-6);
  }
  .row:first-child { border-top: 0; }
  .row.selected { background: var(--accent-subtle); }
  .row-main { display: grid; flex: 1 1 18rem; gap: var(--space-1); min-width: 0; }
  .row-title { font: var(--text-card-title); margin: 0; overflow-wrap: anywhere; }
  .row-title .version { color: var(--text-muted); font: var(--text-meta); margin-left: var(--space-2); white-space: nowrap; }
  .row-meta { color: var(--text-muted); font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
  .row-side { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); justify-content: flex-end; }
  .note { color: var(--text-muted); font: var(--text-meta); margin: 0; max-width: 70ch; }
  .tech { color: var(--text-muted); font: var(--text-meta); }
  .tech summary { border-radius: var(--r-sm); color: var(--text); cursor: pointer; font: var(--text-label); min-height: 24px; padding: var(--space-1) 0; width: fit-content; }
  .tech ul, .tech dl { display: grid; gap: var(--space-1); margin: var(--space-2) 0 0; padding-left: var(--space-4); }
  .tech code, .mono { font-family: var(--font-mono); font-size: 0.85em; overflow-wrap: anywhere; }
  .inline-error { margin-top: var(--space-2); }
  .num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  @media (max-width: 760px) {
    .row { padding: var(--space-4); }
    .row-side { justify-content: flex-start; }
  }
`;
