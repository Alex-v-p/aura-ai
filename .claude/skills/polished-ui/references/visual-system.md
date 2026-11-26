# Visual system starter

Use these only when the project has no tokens of its own, or to tidy up inconsistent ones.

## Spacing scale (4px base)
`0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96` (Tailwind: `0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24`)

Typical use:
- Inside controls: 8–12px vertical, 12–16px horizontal
- Between related fields: 16px. Between groups/sections: 32–48px.
- Card padding: 16px (compact), 24px (default)
- Page gutters: 16px mobile, 24–32px desktop

## Type scale
| Token | Size / line-height | Use |
|------|------|-----|
| xs | 12 / 16 | Badges, tiny meta (sparingly) |
| sm | 14 / 20 | Body in dense operator tools, table cells, help text |
| base | 16 / 24 | Body default, assistant/chat body minimum |
| lg | 18 / 28 | Lead text, chat message body |
| xl | 20 / 28 | Section titles |
| 2xl | 24 / 32 | Page titles (tools) |
| 3xl | 30 / 36 | Page titles (user-facing app pages) |

Font choice per character (always with system fallback):
- Calm/neutral tools: a robust sans with good digits (e.g. "Source Sans 3", "IBM Plex Sans", "Public Sans", "Noto Sans").
- Friendly user-facing apps: a humanist sans (e.g. "Nunito Sans", "Fira Sans", "Open Sans").
- If the product already defines a brand font, use that instead.
- Check that the font handles accented characters (é, ü, ñ), long words and code/monospace snippets well.

## Color tokens template (CSS variables)
```css
:root {
  /* neutrals: slightly tinted toward the accent hue */
  --bg: #ffffff;           --surface: #f7f8fa;      --surface-raised: #ffffff;
  --border: #e3e6eb;       --border-strong: #c9ced6;
  --text: #1b1f24;         --text-muted: #5b6470;   --text-subtle: #7a838f; /* only for non-essential meta */
  /* accent: one hue, a few shades */
  --primary: #1d5fbf;      --primary-hover: #174f9f; --primary-subtle: #e8f0fb; --on-primary: #ffffff;
  /* semantic */
  --success: #1e7a46;      --success-subtle: #e6f4ec;
  --warning: #9a5b00;      --warning-subtle: #fdf3e1;
  --danger:  #b42318;      --danger-subtle:  #fdecea;
  --info:    #1d5fbf;      --info-subtle:    #e8f0fb;
  --focus-ring: 0 0 0 3px color-mix(in srgb, var(--primary) 35%, transparent);
  --radius-sm: 6px; --radius-md: 8px; --radius-lg: 12px;
  --shadow-1: 0 1px 2px rgb(16 24 40 / .06), 0 1px 3px rgb(16 24 40 / .08);
  --shadow-2: 0 8px 24px rgb(16 24 40 / .12);
}
```
Change the accent hue to fit the app. Recheck contrast after any change (text on `--bg`,
`--surface`, `--primary-subtle`; `--on-primary` on `--primary`).

Dark mode, if supported: don't just invert. Use dark grays (not pure black) for surfaces, lighter
surfaces for higher elevation, slightly desaturated accents, and recheck contrast.

## Layout patterns
- **Operator tool (e.g. Observatory):** left side navigation (collapsible), top bar with search and user menu, page header (title + primary action right-aligned), content max-width ~1200–1440px.
- **Personal assistant view (e.g. Aura chat):** simple top header or slim sidebar, single centered column max ~720–800px for the conversation or form, clear composer, help nearby.
- **Detail page:** header with title, status badge and actions. Main column with content plus a side column for metadata and history on wide screens (stacked on mobile).
- **Lists:** toolbar (search, quick filters, primary action) → table → pagination ("1–25 of 312").

## shadcn/ui + Tailwind notes
- Theme through the CSS variables in `globals.css`/`index.css`, not by hardcoding colors in components.
- Use the existing `Button` variants (`default`, `secondary`, `outline`, `ghost`, `destructive`) consistently. Don't invent one-off classes.
- Replace scattered `text-gray-*`/`bg-slate-*` utilities with the semantic tokens (`text-muted-foreground`, `bg-muted`, `border-border`).
- Remove leftover template content and demo gradients.
