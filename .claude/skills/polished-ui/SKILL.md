---
name: polished-ui
description: Makes user interfaces look professional and visually polished while keeping them easy to use. Use whenever you build or restyle a page, screen, component, layout, dashboard, form, table, landing page or design system in any frontend stack (React, Vue, Svelte, Angular, HTML/CSS, Tailwind, shadcn/ui), or when the user says the UI looks ugly, dated, messy, amateurish, bland, inconsistent, "AI-generated" or needs to look better/more modern. Covers layout, spacing, typography, color, components, states and responsive behavior, and ends by checking real screenshots. Works together with the simple-ux skill (simple-ux decides what to show; this decides how it looks).
---

# Polished UI: looks good, stays usable

Beauty serves use. Polish means **clear hierarchy, consistent rhythm and careful details**, not
decoration. A plain interface that's consistent beats a flashy one that isn't.

When this skill and [simple-ux](../simple-ux/SKILL.md) both apply, run simple-ux first to decide
**what** is on the screen, then use this skill to decide **how** it looks.

## Step 1: Pick a direction (once per app)

The style is decided per app. Before styling, settle these, and write them down as design tokens
(CSS variables, Tailwind theme or the project's existing theme file):

1. **Respect what exists.** If the project already has a theme, component library or tokens
   (Tailwind config, shadcn/ui `globals.css`, MUI theme), extend and tidy them. Don't add a second system.
2. **Match the character to the audience and purpose:**

| App type | Character | Practical choices |
|----------|-----------|-------------------|
| Personal assistant app (e.g. Aura Web: chat, agents, memory, research) | Friendly, calm, very clear | Larger type (16–18px body), generous spacing, one task per view, help nearby, a warm but restrained accent |
| Operator / monitoring tool (e.g. Observatory Web: runs, traces, evaluations) | Calm, efficient, trustworthy | Neutral base, one accent color, compact-but-airy density, 14–15px body text, strong tables, filters and status badges, minimal decoration |
| Settings / configuration screens | Professional, structured | Like the operator tool, with clear grouping and visible save state |
| Admin / CMS editor | Dense, predictable | Efficient layouts, side navigation, keyboard friendly, visible save state |

3. **Choose a small, deliberate palette:** neutrals (8–10 grays, slightly tinted toward the
   accent), **one** primary/brand color with shades, and semantic colors (success, warning,
   danger, info). If the product already has a brand palette, use it.
4. **Choose one typeface** (two at most: one for headings, one for body). Pick it for the
   character, with a solid system-font fallback. Good text sizes for apps come before novelty.

See [references/visual-system.md](references/visual-system.md) for ready-made scales and token templates.

## Step 2: Build with the fundamentals

**Hierarchy:** use size, weight and color, in that order of preference.
- Each screen has a clear focal point: page title → primary action → main content.
- De-emphasize secondary things (gray text, smaller, lighter weight) rather than shouting the important ones.
- Labels are quieter than values. Metadata is quieter than content.
- Check the design would still work in grayscale. Color comes last.

**Spacing and layout**
- Use **one spacing scale** (4px base: 4, 8, 12, 16, 24, 32, 48, 64). No arbitrary values like 13px or 27px.
- Use spacing to group: elements are closer to what they belong to than to anything else.
  Prefer spacing over divider lines and boxes.
- Start with more whitespace than feels needed, then tighten.
- Align to a grid. Left-align text and form fields. Center only short, standalone things (empty states, login cards).
- Limit line length for reading text to ~60–80 characters (`max-w-prose`).
- Don't stretch content to fill ultra-wide screens. Use a max container width.

**Typography**
- A fixed type scale (e.g. 12, 14, 16, 18, 20, 24, 30, 36). At most 3–4 sizes per screen.
- Body line-height ~1.5, headings ~1.2. Two or three weights (400, 500/600, 700).
- Use sentence case for headings and buttons. Avoid ALL CAPS except tiny labels with extra letter spacing.
- Tabular numbers (`font-variant-numeric: tabular-nums`) in tables and amounts. Right-align numbers.

**Color**
- Most of the screen is neutral. Accent color is for primary actions, links, focus and selected states.
- Semantic colors only for meaning (status, validation), always paired with an icon or text.
- Text contrast ≥ 4.5:1 (body) and ≥ 3:1 (large text, UI borders/icons). Gray text on colored backgrounds: use a tint of that background instead of gray.
- Routine destructive actions (remove a row) can be quiet. Make them bold red only in the final confirmation.

**Depth and surfaces**
- Pick one approach and use it consistently: subtle borders **or** soft shadows, not both everywhere.
- 2–3 elevation levels (flat page, raised card, floating popover/modal).
- One border radius family (e.g. 6px for inputs/buttons, 8–12px for cards). Don't mix sharp and very round.
- Don't nest cards inside cards.

**Components and states** (every interactive element needs all of them)
- Default, hover, focus-visible (clear ring), active, disabled, loading.
- Buttons: one primary style, one secondary, one quiet/ghost, one destructive. Same height as inputs in the same row.
- Forms: label above field, help text below, error text in place of help text, consistent field widths that fit the expected content.
- Tables: comfortable row height, subtle row separators or zebra, sticky header for long lists, clear sort indicators, hover row highlight.
- Show loading with skeletons that match the layout (not a lone spinner on a blank page). Every list has an empty state and an error state.
- Icons from **one** set (e.g. Lucide), one size per context, with text labels next to icons in navigation and important actions.

**Responsive**
- Design mobile-friendly by default: test at 375px, 768px and 1280px+.
- Tables on small screens: horizontal scroll inside the table container, or a card/list view. The page itself never scrolls sideways.
- Touch targets ≥ 44px on touch devices.

**Motion:** quick and functional (150–250ms ease-out) for hover, open/close and feedback.
Respect `prefers-reduced-motion`. No decorative animation in work tools.

## Avoid the "generic AI look"

- Purple/blue gradients everywhere, gradient text, glowing blobs as decoration.
- Emoji as icons. Random mixed icon sets.
- Everything centered, everything in a card, every card with a heavy shadow.
- Hero sections and marketing fluff in operator tools and inside the app. Working screens open on the work.
- Five font sizes and four grays on one card. Inconsistent radii and spacing.
- Placeholder text ("Lorem ipsum", "Welcome to your dashboard!") left in.
- Low-contrast light-gray text for important content.

## Step 3: Check the result in screenshots (required)

Don't report UI work as done based only on the code. After building or changing UI:

1. Start the app (the project's dev server via `preview_start` / the `run` skill, or open the
   HTML file) and open the changed screens in the browser.
2. Take screenshots at **desktop (~1280px)** and **mobile (375px)** widths, plus dark mode if the app supports it.
3. Review them against [references/visual-review.md](references/visual-review.md): alignment,
   spacing rhythm, hierarchy (squint test), contrast, overflow/clipping, wrapping of long
   words and labels, empty/loading/error states, and focus rings via keyboard.
4. Fix what you find and screenshot again. Repeat until it passes. Reset the viewport afterward.
5. In your report, mention what you checked and anything you couldn't check (e.g. screens behind
   a login you couldn't reach).

If the app can't be run here, say so plainly and list what still needs a visual check.
