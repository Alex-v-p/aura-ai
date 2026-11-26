---
name: simple-ux
description: Keeps apps easy for non-technical users while keeping all of their features. Use whenever you build, change or review a user-facing screen, form, dashboard, settings page, first-run flow, admin panel, error message or UI copy, especially for everyday users or other people who aren't developers. Also use when the user says the UI is too complex, cluttered, confusing, too technical, overwhelming or "not user friendly", or asks to simplify, declutter or make something easier, more intuitive or accessible. Moves complexity out of the user's way instead of removing it.
---

# Simple UX: hide complexity, keep capability

The goal is not fewer features. The goal is that **a first-time, non-technical user can finish
the most common task without help**, while experienced users can still reach every advanced
feature. Never simplify by deleting a capability or weakening the backend. Move it, put a
sensible default on it, or automate it.

> Complexity belongs in the system, not on the screen.

## Step 1: Know who uses it and what they need to do (before writing UI)

Before you write or change a screen, write down briefly (in your reasoning or a comment for the
user when it isn't obvious):

1. **Who** the primary user is, in plain terms (e.g. "someone at home asking their
   personal assistant to plan a trip", not "the user"). If unknown, assume a **non-technical
   person using their personal AI assistant**: uses it regularly, isn't technical, and doesn't
   read manuals. Aura also serves operators inspecting runs and evaluations in Observatory, and
   people adjusting settings or agents. Then design the main flow for the
   primary group and give the others their own entry points or role-based views, not one screen
   that tries to please everyone.
   - *Frequent power users (operators in Observatory):* efficiency counts. Fewer clicks, keyboard support, saved filters, bulk actions, a predictable layout.
   - *Occasional users (first-time or infrequent assistant users):* guidance counts. One task per page, step-by-step, explanations, help nearby.
2. **The top 1–3 tasks** they come to this screen for. These get the most visual weight.
3. **The words they use.** Use their domain language, never the data model's
   ("request", not `ticket_entity`; "send", not "submit payload").

## Step 2: Sort every feature into a tier

Every control, field, column, option and menu item goes in exactly one tier:

| Tier | Who / how often | Where it lives |
|------|-----------------|----------------|
| **Core** | Most users, most visits | Visible right away. One clear primary action. |
| **Occasional** | Some users, sometimes | One click away: "More options", an expandable section, a secondary menu, a row's "…" menu. |
| **Expert / admin** | Few users, rarely | A separate settings/advanced area, an admin role, or a keyboard shortcut. Gated by role where possible. |
| **Automatic** | Nobody should have to decide | No UI. Infer it, give it a default, or work it out (dates, IDs, formats, units, ordering, retries). |

Rules of thumb:
- If you can't tell whether something is Core, it isn't.
- Before adding a setting, ask: "Can the system decide this instead?" Choose **Automatic** when you can.
- Keep disclosure to **two levels at most** (visible → one click). Deeper nesting hides things.
- Never hide in a lower tier anything that is **needed to finish the main task**, about **safety
  or legal matters**, or that has **consequences the user must see** (cost, deadlines,
  irreversibility).

For large features, show the user the tier map before you build it. It's the cheapest moment to
correct it.

## Step 3: Apply the core rules

**Layout and flow**
- **One primary action per screen**, visually dominant. The other actions are secondary (outline/link style).
- Organize navigation around **tasks** ("Start a research task"), not around database tables or system modules.
- Use a **step-by-step flow (wizard)** for long, rare or high-stakes processes. Use a **single form** for frequent, short ones. Show progress ("Step 2 of 4").
- **Group** related fields under clear headings. Aim for ≤ 7 visible fields per group. Split or disclose the rest.
- Lists and tables: show the 3–5 columns people actually scan. Put the rest in a column picker or a detail view.
- Every empty state tells the user **what this is and how to start**, with a button.

**Defaults and input**
- Pre-fill everything you can know or reasonably guess. A good default beats a good explanation.
- Prefer choosing over typing: dropdowns, radio buttons, date pickers, autocomplete.
- Validate inline as people go, not only on submit. Accept flexible formats (spaces in IBAN, `1/2/2026` or `01-02-2026`) and normalize them yourself.
- Mark the few **optional** fields as "(optional)" instead of putting asterisks on the many required ones.

**Language: UI text is plain language (B1 level)**, in the language the project sets
- Short sentences (max ~15–20 words). Active voice. Everyday words.
- Address the reader directly and **consistently**: follow the tone the project already uses. Never mix tones in one app.
- No jargon, tech terms, codes, IDs, stack traces or internal names in the UI. See the
  rewrite table in [references/patterns.md](references/patterns.md).
- Buttons say what happens: "Send request", "Save changes", "Delete 3 files". Never "OK", "Submit" or "Execute".
- Every error message says **what went wrong and how to fix it**, in human terms, next to the field it concerns.
- Dates, times and amounts in the project's locale, written the way people say them ("3 November 2026", "14:05"). Set the page's `lang` attribute.
- Code, comments and identifiers stay in the project's own language (usually English). Only user-facing text follows the UI language.

**Feedback and safety**
- Always show system status in plain terms ("Saving…", "Saved 2 minutes ago", "We're checking your documents. This usually takes 1 day.").
- **Undo beats confirmation dialogs** for routine actions. Keep confirmations for truly irreversible or high-impact actions, and state the consequence ("This permanently deletes 12 records").
- Prevent errors before you handle them: disable impossible options and explain why on hover/focus.

**Accessibility (not optional, target WCAG 2.2 AA)**
- Use semantic HTML, label every input, make everything keyboard-reachable with visible focus, and keep contrast ≥ 4.5:1.
- Don't convey meaning with color alone. Click targets ≥ 24×24 px (44 px on touch).

## Step 4: Keep the power (non-negotiable)

Simplifying the surface must not reduce what the software can do:
- **Relocate, don't remove.** Every capability that existed is still reachable (Occasional/Expert tier).
- Give power users **accelerators** that don't clutter: keyboard shortcuts, bulk actions that appear when there's a selection, saved filters/views, import/export, an "Advanced" section, an API.
- **Role-based views**: admins see admin tools, regular users don't see them at all (not even disabled).
- Backend logic, validation, data model and integrations keep their full rigor. Simplicity is a presentation-layer concern plus smart defaults.
- If a simplification would truly drop functionality, **say so to the user and ask**. Don't cut it silently.

## Step 5: Review before you finish

Run the checklist in [references/review-checklist.md](references/review-checklist.md) on any
screen you built or changed. At minimum, check:

1. **5-second test:** could a newcomer say what this screen is for and what to click first?
2. **Count the Core:** is there exactly one primary action, and is every visible element needed by most users?
3. **Jargon scan:** grep the UI strings for technical terms, codes and internal names.
4. **Nothing lost:** list any capability that moved, and where it went now.
5. **See it:** open the changed screens in the browser and check them in screenshots at desktop
   and mobile widths (the [polished-ui](../polished-ui/SKILL.md) skill describes how). Code that
   looks simple can still render as a cluttered screen. If you can't run the app, say so.

For how it looks (layout, spacing, type, color), also apply the polished-ui skill.

When you report back, briefly say what you put in which tier and where advanced features now
live, so the user can check the trade-offs.

## Anti-patterns to avoid

- One giant settings page or form showing every option "just in case".
- Screens that mirror the database (one tab per table, raw field names as labels).
- Toolbars with 15 equal-weight icon buttons and no labels.
- Raw errors: `Error 500`, `NullReferenceException`, `Validation failed: field_x`.
- Modal stacks (a dialog opening a dialog) and nesting three or more levels deep.
- "Simplifying" by removing features, hardcoding values experts need, or weakening validation.
- Asking the user for something the system already knows (their name, today's date, their timezone).

See [references/patterns.md](references/patterns.md) for concrete before/after patterns
(forms, tables, dashboards, settings, errors, first use).
