# Pattern catalog: simple surface, full capability

Read the section that matches what you are building.

## Forms

**Before:** 25 fields on one page, every field marked with an asterisk, technical labels, and validation only on submit.

**After:**
- Split by meaning into steps or titled groups ("About you", "Your request", "Documents").
- Pre-fill from what's already known (profile, previous request, eID/login data, address lookup from postal code).
- Fields that apply only in some cases appear only when they're relevant (conditional reveal).
  Example: "Are you applying on behalf of a company?" → Yes reveals the company fields.
- Collapse optional extras under "Add more details (optional)".
- Show a summary review step before final submission for high-stakes forms.
- Save drafts automatically so leaving the page loses nothing.

## Tables and lists

- Default view: 3–5 meaningful columns, sorted the way users usually need (newest first, or "needs my action" first).
- Status as a human-readable badge ("Waiting for you", "Approved"), not codes (`ST_03`).
- Row actions in a "…" menu. Only the single most common action stays inline.
- Bulk actions bar appears **only when rows are selected**.
- Filters: 1–3 common quick filters visible. "More filters" for the rest. Let users save views.
- Column picker, export (CSV/Excel), and density toggle for power users: present but quiet.

## Dashboards

- Open with **"what needs my attention"** (tasks, alerts, deadlines), not with the metrics you happen to have.
- ≤ 4–6 key numbers, each with context (trend, target, or comparison) and plain labels.
- Every number links to the list behind it.
- Detailed analytics live on a separate "Reports" page.

## Settings

- Group by what the user wants to achieve ("Notifications", "Privacy", "Team"), not by system component.
- Sensible defaults so most users never visit settings.
- "Advanced" section at the bottom, collapsed, for expert options. Admin-only settings shown only to admins.
- Each setting has a one-line plain explanation of its effect.
- Changes save automatically with a "Saved" confirmation, or one clear "Save changes" button. Never a mix.

## Errors and validation

Write UI text in plain language, in the project's UI language and tone.

| Instead of | Write |
|-----------|-------|
| `Invalid input` | "Enter a date like 15/03/2026." |
| `Error 500: Internal Server Error` | "Something went wrong on our side. Your work is saved. Try again in a minute." |
| `Authentication failed` | "This email address and password don't match. Try again or reset your password." |
| `Field 'tax_id' is required` | "Enter your tax number (it's on your registration letter)." |
| `Upload failed: file exceeds max size` | "This file is too large (max. 10 MB). Choose a smaller file or a PDF." |
| `Permission denied` | "You can't change this. Ask your administrator for access (name/link)." |
| `No records found` | "There are no requests yet. [New request]" |

Log the technical details for developers (console/server logs, a copyable reference code such as "Reference: 7F3A-21"), but keep them off the main message.

## Wording replacements

| Technical / jargon | Plain wording |
|-----------|-------|
| Authenticate / Login | Sign in |
| Logout | Sign out |
| Submit (when it just saves) | Say what happens: Send / Save / Request |
| Execute / Run | Start |
| Entity / record / object / item | The real name: request, case, invoice, conversation |
| Configure / parameters | Settings / choose |
| Synchronize / propagate | Update |
| Null / N/A / undefined | "Not filled in" or hide the field |
| Timestamp | Date and time ("Today at 14:05") |
| Deprecated | No longer in use |
| Purge / truncate | Delete permanently |
| Workflow state | Status |
| Dashboard (for a task list) | Overview / My tasks |
| Upload | Add file |
| Validate | Check |
| Response | Answer |
| Notification | Message |
| Template | Template (keep when users know it) |
| Draft | Draft |

## First use

- First screen after login: one clear next step ("Start your first request").
- Contextual help (a short "?" tooltip or "What's this?" link) beats tours and long manuals.
- Keep sample data or templates so empty screens aren't intimidating.
- Don't show any feature that needs setup until the user needs it ("Connect your calendar" appears when they first schedule something).

## Power-user accelerators (keep these, they don't add clutter)

- Keyboard shortcuts (list them under "?" or a help menu).
- Command palette / global search (Ctrl+K) to reach any feature by name.
- Saved views/filters, templates, duplicate/clone.
- Bulk edit, import/export, API access.
- An "Advanced mode" or "Show all options" toggle, remembered per user.

## Complex features: how to simplify without losing anything

1. **List** everything the feature can do.
2. **Find the 80% path**: the most common way it's used. Make that path a few clicks with defaults.
3. **Template/preset** the next most common variants ("Use a template: Standard permit / Event permit").
4. **Disclose** the remaining options one level down, grouped and explained.
5. **Automate** decisions that have an obvious right answer.
6. **Verify** that every item from step 1 is still reachable.
