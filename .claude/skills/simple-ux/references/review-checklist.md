# Simple UX review checklist

Go through each screen you built or changed. Fix what fails, or tell the user why it can't be fixed.

## Clarity
- [ ] A newcomer can tell within 5 seconds what the screen is for (clear page title and one-line intro if needed).
- [ ] Exactly **one** visually dominant primary action.
- [ ] Everything that is visible right away belongs to the Core tier (used by most users, most visits).
- [ ] Disclosure is at most two levels deep (no menu → submenu → dialog → tab).
- [ ] Empty states explain what to do and offer a button.

## Language
- [ ] No technical terms, internal names, IDs, codes, enums or raw field names in visible text.
- [ ] Buttons describe the outcome ("Send request"), never "OK"/"Submit"/"Execute".
- [ ] Error messages: what happened + how to fix it, placed next to the problem.
- [ ] UI text is plain language (B1): short, active sentences, in the project's UI language. One consistent tone and form of address. No leftover jargon or placeholder words.
- [ ] Consistent terms (don't mix "request", "case" and "ticket" for the same thing).
- [ ] Dates, times and amounts use the locale the project sets. The page has the right `lang` attribute.
- [ ] Strings aren't concatenated, so translation stays possible later.

## Effort
- [ ] Nothing is asked that the system already knows or can look up.
- [ ] Good defaults are pre-filled. Optional fields are marked "(optional)".
- [ ] Choosing beats typing where possible. Input formats are flexible and normalized.
- [ ] Drafts or progress are saved, so leaving loses nothing.

## Safety and feedback
- [ ] Status is always visible in plain terms (saving, saved, processing, done, and how long).
- [ ] Routine actions can be undone. Irreversible ones confirm and state the consequence.
- [ ] Impossible actions are prevented (disabled with an explanation), not punished with an error.

## Accessibility (WCAG 2.2 AA)
- [ ] Every input has a visible label. Errors are linked to inputs (`aria-describedby`).
- [ ] The full flow works by keyboard alone, with a visible focus indicator.
- [ ] Contrast ≥ 4.5:1 for text. Meaning is never conveyed by color alone.
- [ ] Targets ≥ 24×24 px (44 px on touch). Works at 200% zoom and on a phone width.

## Capability preserved
- [ ] Every feature that existed before is still reachable (list what moved and where).
- [ ] Advanced/admin features are reachable for the people who need them (role, Advanced section, shortcut, command palette).
- [ ] No backend validation, business rules, or integrations were weakened to make the UI simpler.
- [ ] Anything that truly got removed was agreed with the user.

## Report back
Summarize for the user in a few lines:
- Core tier: what is shown up front.
- Moved: what now lives one click away or in Advanced/Admin, and where.
- Automated: decisions the system now makes for the user.
- Open questions: trade-offs the user should decide.
