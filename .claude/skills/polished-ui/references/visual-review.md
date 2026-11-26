# Visual review (use with real screenshots)

Check each changed screen at ~1280px and 375px (and dark mode if supported).

## First look
- [ ] Squint test: the title, primary action and main content stand out in that order.
- [ ] Nothing looks unfinished: no placeholder text, broken images, default browser styles or debug output.
- [ ] The screen fits the app's character (calm operator tool vs friendly assistant app), with no stray decoration.

## Rhythm and alignment
- [ ] Spacing follows the scale. Similar gaps are identical everywhere.
- [ ] Left edges line up (titles, fields, table columns, cards).
- [ ] Related items are grouped by proximity. Sections are clearly separated.
- [ ] Buttons and inputs in one row share the same height and baseline.

## Type and color
- [ ] At most 3–4 text sizes on the screen. Consistent weights.
- [ ] Body text contrast ≥ 4.5:1. No important information in light gray.
- [ ] The accent color is used only for actions, links, focus and selection.
- [ ] Status colors always come with text or an icon.

## Robustness
- [ ] Long content: long compound words, long names, 3-line titles, big numbers. Nothing overflows, clips or overlaps (use `break-words`/`hyphens: auto` with the page's `lang` set).
- [ ] Empty, loading (skeleton) and error states look intentional.
- [ ] No horizontal page scroll on mobile. Tables scroll inside their container or become cards.
- [ ] Keyboard: Tab through the screen. The focus ring is always visible and the order is logical.
- [ ] Hover/active/disabled states exist and look consistent.

## Consistency with the rest of the app
- [ ] Same components, radii, shadows, icon set and spacing as the other screens.
- [ ] No new one-off colors or font sizes. Tokens are used instead of hardcoded values.
